import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
} from 'typeorm';

import type { Listing } from './listing.entity.js';

import { primaryAsUuidEntityFactory } from './shared.js';

@Entity('listing_assets')
@Check(`"upload_status" IN ('pending', 'completed')`)
@Index(['key'], { unique: true })
export class ListingAsset extends primaryAsUuidEntityFactory('id') {
  @ManyToOne('Listing', (l: Listing) => l.assets, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'listing_id' })
  listing: Listing;

  @Column('uuid', { nullable: false })
  listingId: string;

  /** Bucket key */
  @Column('text', { nullable: false })
  key: string;

  @Column('text', { nullable: false })
  contentType: string;

  @Column('text', { nullable: false, default: 'pending' })
  uploadStatus: 'pending' | 'completed';

  @CreateDateColumn({ type: 'timestamp with time zone', nullable: false })
  createdAt: string;
}
