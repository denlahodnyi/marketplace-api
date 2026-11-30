import type { RedisClientType } from '@keyv/redis';

import { CACHE_MANAGER, Cache } from '@nestjs/cache-manager';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  detectContentType,
  InjectDisk,
  StorageFileNotFoundError,
  type StorageDisk,
} from '@nestjs/storage';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import { Repository, DataSource } from 'typeorm';

import type { UserInRequest } from '../common/app.js';
import type { Env } from '../config/index.js';

import { ListingAsset } from '../entities/listing-asset.entity.js';
import { Listing } from '../entities/listing.entity.js';
import { ListingAdminReview } from '../entities/listingAdminReview.entity.js';
import { REDIS_CACHE_CLIENT } from '../redis/redis.module.js';

/** What a product photo may be, wherever it is uploaded from. */
const LISTING_IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMG_SIZE = 5 * 1024 * 1024; // 5 MiB
/** Every photo gets a new key, so browsers and the CDN may cache it forever. */
const LISTING_IMG_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpeg',
  'image/webp': '.webp',
};

@Injectable()
export class ListingsService {
  constructor(
    @InjectRepository(Listing)
    private readonly listingsRepo: Repository<Listing>,
    @InjectRepository(ListingAsset)
    private readonly listingAssetsRepo: Repository<ListingAsset>,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<Env, true>,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    @Inject(REDIS_CACHE_CLIENT) private readonly redis: RedisClientType,
    @InjectDisk('private') private readonly privateBucket: StorageDisk,
  ) {}

  async createListing(body: Partial<Listing>) {
    const l = this.listingsRepo.create(body);
    l.status = 'on_review';
    const listing = await this.listingsRepo.save(l);
    return listing;
  }

  async updateListing(
    listingId: string,
    updatedListing: Partial<Listing>,
    user: UserInRequest,
  ) {
    const listing = await this.listingsRepo.findOne({
      where: { listingId },
      relations: { assets: true, user: true },
      select: {
        assets: {
          key: true,
          contentType: true,
          uploadStatus: true,
        },
      },
    });
    if (!listing) throw new NotFoundException("Listing doesn't exist");
    if (listing?.user.userId !== user.userId) throw new ForbiddenException();
    if (updatedListing.categoryId)
      listing.categoryId = updatedListing.categoryId;
    if (updatedListing.currency) listing.currency = updatedListing.currency;
    if (updatedListing.description)
      listing.description = updatedListing.description;
    if (updatedListing.itemCondition)
      listing.itemCondition = updatedListing.itemCondition;
    if (updatedListing.price) listing.price = updatedListing.price;
    if (updatedListing.quantity) listing.quantity = updatedListing.quantity;
    if (updatedListing.sellingMethod)
      listing.sellingMethod = updatedListing.sellingMethod;
    if (updatedListing.title) listing.title = updatedListing.title;
    listing.status = 'on_review';
    const result = await this.listingsRepo.save(listing);
    await this.cache.del(`listing:${listingId}`);
    return (await this.addAssetsUrlHelper([result]))[0];
  }

  async createImageUpload(
    listingId: string,
    contentType: string,
    size: number,
  ) {
    // TODO: add idempotency key?
    const listing = this.listingsRepo.findOneBy({ listingId });

    if (!listing) {
      throw new NotFoundException("Listing doesn't exist");
    }
    if (!LISTING_IMG_TYPES.includes(contentType)) {
      throw new UnsupportedMediaTypeException(
        `Image must be one of: ${LISTING_IMG_TYPES.join(', ')}`,
      );
    }
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_IMG_SIZE) {
      throw new BadRequestException(
        `Size must be between 1 and ${MAX_IMG_SIZE} bytes`,
      );
    }
    const key = `incoming/listings/${listingId}/${randomUUID()}`;
    const upload = await this.privateBucket.signedUpload(key, {
      contentType,
      contentLength: size,
      expiresIn: '10m',
    });
    await this.listingAssetsRepo.insert(
      this.listingAssetsRepo.create({
        key,
        listingId,
        contentType,
        uploadStatus: 'pending',
      }),
    );
    return { key, ...upload };
  }

  async completeImageUpload(listingId: string, key: string) {
    const listing = this.listingsRepo.findOneBy({ listingId });

    if (!listing) {
      throw new NotFoundException("Listing doesn't exist");
    }
    const prefix = `incoming/listings/${listingId}/`;
    if (
      typeof key !== 'string' ||
      !key.startsWith(prefix) ||
      !/^[0-9a-f-]{36}$/.test(key.slice(prefix.length))
    ) {
      throw new BadRequestException('Unknown upload');
    }
    const file = await this.privateBucket.stat(key).catch((error: unknown) => {
      if (error instanceof StorageFileNotFoundError) {
        throw new BadRequestException('Upload the file first');
      }
      throw error;
    });
    if (file.size > MAX_IMG_SIZE) {
      await this.privateBucket.delete(key);
      throw new PayloadTooLargeException('File too large');
    }
    // The client chose the Content-Type: check what the bytes are
    const head = await this.privateBucket.get(key, {
      range: { start: 0, end: 15 },
    });
    const type = detectContentType(await buffer(head.body));
    if (!type || !LISTING_IMG_TYPES.includes(type)) {
      await this.privateBucket.delete(key);
      throw new UnsupportedMediaTypeException(
        `A photo must be one of: ${LISTING_IMG_TYPES.join(', ')}`,
      );
    }
    const finalImgKey = `listings/${listingId}/${randomUUID()}${EXTENSIONS[type as keyof typeof EXTENSIONS]}`;
    const { body } = await this.privateBucket.get(key);
    await this.privateBucket.put(finalImgKey, body, {
      contentType: type,
      contentLength: file.size,
      cacheControl: LISTING_IMG_CACHE_CONTROL,
    });
    await this.privateBucket.delete(key);
    const asset = await this.listingAssetsRepo.findOneBy({
      key,
      uploadStatus: 'pending',
    });
    if (!asset) {
      await this.privateBucket.delete(finalImgKey);
      throw new BadRequestException('Unknown upload');
    }
    await this.listingAssetsRepo.update(
      { id: asset.id },
      { key: finalImgKey, uploadStatus: 'completed' },
    );

    return {
      listingId,
      url: this.config.get('CDN_URL')
        ? this.privateBucket.url(finalImgKey)
        : await this.privateBucket.signedUrl(finalImgKey, {
            expiresIn: '15m',
          }),
    };
  }

  async findListingById(listingId: string) {
    const cacheKey = `listing:${listingId}`;
    const isDemo = process.env.ENABLE_CACHE_DEMO_STATS === 'true';
    if (isDemo) {
      await this.redis.increx(cacheKey + ':reqCount', {
        expiration: { type: 'PX', value: 30_000 },
      });
    }
    const hit = await this.cache.get(cacheKey);
    if (hit) return hit as Listing | null;
    // Stampede protection via lock
    const token = randomUUID();
    const lockKey = `lock:listing:${listingId}`;
    const lock = await this.redis.set(lockKey, token, {
      condition: 'NX',
      expiration: { type: 'PX', value: 5000 },
    });
    // TODO: add fencing token
    if (lock === 'OK') {
      try {
        const result = await this.listingsRepo.findOne({
          where: { listingId },
          relations: { assets: true },
          select: {
            assets: {
              key: true,
              contentType: true,
              uploadStatus: true,
            },
          },
        });
        if (isDemo) {
          await this.redis.increx(cacheKey + ':dbHits', {
            expiration: { type: 'PX', value: 30_000 },
          });
        }
        this.cache.set(
          cacheKey,
          result,
          300_000 + Math.floor(Math.random() * 60_000), // ttl: 5m + jitter: 0-1m
        );
        return result;
      } finally {
        await this.redis.delEx(lockKey, {
          condition: 'IFEQ',
          matchValue: token,
        });
      }
    }

    for (let i = 0; i < 5; i++) {
      await setTimeout(1000);
      const retryHit = await this.cache.get(cacheKey);
      if (retryHit) return retryHit as Listing | null;
    }

    // Fallback
    const result = await this.listingsRepo.findOne({
      where: { listingId },
      relations: { assets: true },
      select: {
        assets: {
          key: true,
          contentType: true,
          uploadStatus: true,
        },
      },
    });
    if (isDemo) {
      await this.redis.increx(cacheKey + ':dbHits', {
        expiration: { type: 'PX', value: 30_000 },
      });
    }
    return result;
  }

  async findListingByIdWithAssets(listingId: string) {
    const listing = await this.findListingById(listingId);
    if (!listing) return listing;
    return (await this.addAssetsUrlHelper([listing]))[0];
  }

  getOnReviewListings() {
    return this.listingsRepo.find({ where: { status: 'on_review' }, take: 20 });
  }

  async getAllListings(query: {
    pagination: { offset: number; limit: number };
  }) {
    const cacheKey = `catalog:offset:${query.pagination.offset}:limit:${query.pagination.limit}`;
    const hit = await this.cache.get(cacheKey);
    if (hit) return hit as Listing[];
    const result = await this.listingsRepo.find({
      where: { status: 'active' },
      take: query.pagination.limit,
      skip: query.pagination.offset,
      relations: { category: { parentCategory: true }, assets: true },
      select: {
        assets: {
          key: true,
          contentType: true,
          uploadStatus: true,
        },
      },
    });
    // Cache only first page
    if (query.pagination.offset === 0)
      this.cache.set(
        cacheKey,
        result,
        60_000 + Math.floor(Math.random() * 60_000), // ttl: 1m + jitter: 0-1m
      );
    return result;
  }

  async findAllListingsWithAssets(query: {
    pagination: { offset: number; limit: number };
  }) {
    const listings = await this.getAllListings(query);
    return await this.addAssetsUrlHelper(listings);
  }

  /**
   * Admin declines listing
   */
  declineListing(listingId: string, adminId: string, reason: string) {
    return this.dataSource.transaction(async (tx) => {
      await tx
        .getRepository(Listing)
        .findOne({ where: { listingId }, lock: { mode: 'for_no_key_update' } });
      const review = new ListingAdminReview();
      review.listingId = listingId;
      review.adminId = adminId;
      review.status = 'decline';
      review.declineReason = reason;
      review.reviewedAt = new Date().toISOString();
      await tx.getRepository(ListingAdminReview).save(review);
      await tx.getRepository(Listing).update(listingId, { status: 'declined' });
    });
  }

  /**
   * Admin approves listing
   */
  approveListing(listingId: string, adminId: string) {
    return this.dataSource.transaction(async (tx) => {
      await tx
        .getRepository(Listing)
        .findOne({ where: { listingId }, lock: { mode: 'for_no_key_update' } });
      const review = new ListingAdminReview();
      review.listingId = listingId;
      review.adminId = adminId;
      review.status = 'accept';
      review.reviewedAt = new Date().toISOString();
      await tx.getRepository(ListingAdminReview).save(review);
      await tx.getRepository(Listing).update(listingId, { status: 'active' });
    });
  }

  omitPendingAssetsHelper(listings: Listing[]) {
    return listings.map((l) => ({
      ...l,
      assets: l?.assets?.filter((a) => a.uploadStatus === 'completed') ?? [],
    }));
  }

  async addAssetsUrlHelper(listings: Listing[]) {
    return await Promise.all(
      this.omitPendingAssetsHelper(listings).map(async (l) => ({
        ...l,
        assets: await Promise.all(
          l?.assets?.map(async (a) => ({
            ...a,
            url: this.config.get('CDN_URL')
              ? this.privateBucket.url(a.key)
              : await this.privateBucket.signedUrl(a.key),
          })),
        ),
      })),
    );
  }
}
