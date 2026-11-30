import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  SerializeOptions,
  Session,
  UseInterceptors,
} from '@nestjs/common';

import type { UserInRequest } from '../common/app.js';

import { IsPublic } from '../auth/public.decorator.js';
import { User } from '../auth/user.decorator.js';
import {
  CatalogListingResponse,
  CreateListingDto,
  ListingResponse,
  UpdateListingDto,
} from './listing.dto.js';
import { ListingsService } from './listing.service.js';

@Controller('listings')
export class ListingsController {
  constructor(private readonly listingsService: ListingsService) {}

  @UseInterceptors(ClassSerializerInterceptor)
  @SerializeOptions({ type: ListingResponse })
  @Post()
  createListing(
    @Body() body: CreateListingDto, // TODO: take user from req
  ): Promise<Omit<ListingResponse, 'assets'>> {
    return this.listingsService.createListing(body);
  }

  @Post(':listingId/assets/upload')
  createListingAssetUpload(
    @Param('listingId') listingId: string,
    @Body() body: { contentType: string; size: number },
  ) {
    return this.listingsService.createImageUpload(
      listingId,
      body.contentType,
      body.size,
    );
  }

  @Put(':listingId/assets')
  completeListingAssetUpload(
    @Param('listingId') listingId: string,
    @Body('key') key: string,
  ) {
    return this.listingsService.completeImageUpload(listingId, key);
  }

  @IsPublic()
  @UseInterceptors(ClassSerializerInterceptor)
  @SerializeOptions({ type: CatalogListingResponse })
  @Get('all')
  viewCatalog(
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    return this.listingsService.findAllListingsWithAssets({
      pagination: { limit, offset },
    });
  }

  @IsPublic()
  @UseInterceptors(ClassSerializerInterceptor)
  @SerializeOptions({ type: ListingResponse })
  @Get(':listingId')
  viewListingWithId(
    @Param('listingId', new ParseUUIDPipe({ version: '7' })) listingId: string,
    @Session() session: Record<string, any>,
  ): Promise<ListingResponse | null> {
    session.visits = session.visits ? session.visits + 1 : 1; // for the demo:session
    return this.listingsService.findListingByIdWithAssets(listingId);
  }

  @UseInterceptors(ClassSerializerInterceptor)
  @SerializeOptions({ type: ListingResponse })
  @Patch(':listingId')
  modifyListingWithId(
    @Param('listingId', new ParseUUIDPipe({ version: '7' })) listingId: string,
    @Body() body: UpdateListingDto,
    @User() user: UserInRequest,
  ): Promise<ListingResponse> {
    return this.listingsService.updateListing(listingId, body, user);
  }
}
