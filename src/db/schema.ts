import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  passwordHash: text('password_hash'),
  fullName: text('full_name').notNull(),
  firstName: text('first_name').notNull().default(''),
  surname: text('surname').notNull().default(''),
  emailVerified: boolean('email_verified').notNull().default(false),
  emailVerifiedAt: timestamp('email_verified_at'),
  phone: text('phone').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  city: text('city').notNull().default('Harare'),
  country: text('country').notNull().default('Zimbabwe'),
  province: text('province').notNull().default('Harare'),
  suburb: text('suburb').notNull().default(''),
  locationManuallySet: boolean('location_manually_set').notNull().default(false),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  autoTranslateChat: boolean('auto_translate_chat').notNull().default(true),
  bio: text('bio'),
  avatar: text('avatar'),
  datingOptIn: text('dating_opt_in').notNull().default('unset'), // 'unset' | 'yes' | 'no'
  registeredGender: text('registered_gender'), // 'male' | 'female' (locked once registered)
  verificationStatus: text('verification_status').notNull().default('unverified'),
  verificationNote: text('verification_note'),
  verificationBadgeStatus: text('verification_badge_status').notNull().default('not_verified'), // 'not_verified' | 'pending' | 'id_submitted' | 'approved' | 'rejected' | 'paid'
  isBlueVerified: boolean('is_blue_verified').notNull().default(false),
  verificationMethod: text('verification_method'), // 'id' | 'paid' | 'admin' | null
  verifiedAt: timestamp('verified_at'),
  verifiedByAdminId: integer('verified_by_admin_id'),
  verificationRevokedAt: timestamp('verification_revoked_at'),
  verificationRevokedReason: text('verification_revoked_reason'),
  accountStatus: text('account_status').notNull().default('pending'),
  accountApprovalStatus: text('account_approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected' | 'suspended'
  accountStatusReason: text('account_status_reason'),
  accountApprovedAt: timestamp('account_approved_at'),
  accountApprovedByAdminId: integer('account_approved_by_admin_id'),
  tokenVersion: integer('token_version').notNull().default(1),
  walletBalanceUsd: doublePrecision('wallet_balance_usd').notNull().default(0),
  profileViewsCount: integer('profile_views_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  section: text('section').notNull(), // 'job' | 'market' | 'house'
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const jobs = pgTable(
  'jobs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    authorUid: text('author_uid').notNull(),
    authorName: text('author_name').notNull(),
    title: text('title').notNull(),
    employer: text('employer').notNull(),
    description: text('description').notNull(),
    requirements: text('requirements').notNull(),
    salary: text('salary'),
    employmentType: text('employment_type').notNull().default('Full-time'),
    category: text('category').notNull(),
    country: text('country').notNull().default('Zimbabwe'),
    province: text('province').notNull().default(''),
    location: text('location').notNull(),
    whatsapp: text('whatsapp').notNull(),
    approvalStatus: text('approval_status').notNull().default('pending'),
    moderationReason: text('moderation_reason'),
    lifecycleStatus: text('lifecycle_status').notNull().default('active'),
    isSponsored: boolean('is_sponsored').notNull().default(false),
    sponsoredUntil: timestamp('sponsored_until'),
    viewsCount: integer('views_count').notNull().default(0),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('jobs_feed_idx').on(table.approvalStatus, table.lifecycleStatus, table.createdAt),
    index('jobs_user_idx').on(table.userId, table.createdAt),
  ]
);

export const marketItems = pgTable(
  'market_items',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    authorUid: text('author_uid').notNull(),
    authorName: text('author_name').notNull(),
    title: text('title').notNull(),
    price: doublePrecision('price').notNull(),
    currency: text('currency').notNull().default('USD'),
    description: text('description').notNull(),
    category: text('category').notNull(),
    country: text('country').notNull().default('Zimbabwe'),
    province: text('province').notNull().default(''),
    location: text('location').notNull(),
    photos: jsonb('photos').$type<string[]>().notNull().default([]),
    whatsapp: text('whatsapp').notNull(),
    approvalStatus: text('approval_status').notNull().default('pending'),
    moderationReason: text('moderation_reason'),
    lifecycleStatus: text('lifecycle_status').notNull().default('active'),
    isSponsored: boolean('is_sponsored').notNull().default(false),
    sponsoredUntil: timestamp('sponsored_until'),
    viewsCount: integer('views_count').notNull().default(0),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('market_feed_idx').on(table.approvalStatus, table.lifecycleStatus, table.createdAt),
    index('market_user_idx').on(table.userId, table.createdAt),
  ]
);

export const houses = pgTable(
  'houses',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    authorUid: text('author_uid').notNull(),
    authorName: text('author_name').notNull(),
    propertyType: text('property_type').notNull(),
    title: text('title').notNull(),
    country: text('country').notNull().default('Zimbabwe'),
    province: text('province').notNull().default(''),
    suburb: text('suburb').notNull(),
    city: text('city').notNull(),
    price: doublePrecision('price').notNull(),
    bedrooms: integer('bedrooms').notNull().default(1),
    description: text('description').notNull(),
    facilities: jsonb('facilities').$type<string[]>().notNull().default([]),
    photos: jsonb('photos').$type<string[]>().notNull().default([]),
    whatsapp: text('whatsapp').notNull(),
    approvalStatus: text('approval_status').notNull().default('pending'),
    moderationReason: text('moderation_reason'),
    lifecycleStatus: text('lifecycle_status').notNull().default('active'),
    isSponsored: boolean('is_sponsored').notNull().default(false),
    sponsoredUntil: timestamp('sponsored_until'),
    viewsCount: integer('views_count').notNull().default(0),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('houses_feed_idx').on(table.approvalStatus, table.lifecycleStatus, table.createdAt),
    index('houses_user_idx').on(table.userId, table.createdAt),
  ]
);

export const sponsorshipPlans = pgTable('sponsorship_plans', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  durationDays: integer('duration_days').notNull(),
  priceUsd: doublePrecision('price_usd').notNull(),
  isActive: boolean('is_active').notNull().default(true),
});

export const sponsorshipPayments = pgTable('sponsorship_payments', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  listingType: text('listing_type').notNull(), // 'job' | 'market' | 'house'
  listingId: integer('listing_id').notNull(),
  listingTitle: text('listing_title').notNull(),
  planId: integer('plan_id').references(() => sponsorshipPlans.id),
  durationDays: integer('duration_days').notNull(),
  amountUsd: doublePrecision('amount_usd').notNull(),
  paymentMethod: text('payment_method').notNull(),
  paymentReference: text('payment_reference').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'confirmed' | 'rejected' | 'expired'
  adminNote: text('admin_note'),
  confirmedByAdminId: integer('confirmed_by_admin_id'),
  startsAt: timestamp('starts_at'),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const datingPackages = pgTable('dating_packages', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  priceUsd: doublePrecision('price_usd').notNull(),
  minSelections: integer('min_selections').notNull().default(1),
  maxSelections: integer('max_selections'), // null means unlimited
  durationDays: integer('duration_days'), // null means limit-based until used
  isUnlimited: boolean('is_unlimited').notNull().default(false),
  description: text('description').notNull(),
  isActive: boolean('is_active').notNull().default(true),
});

export const datingProfiles = pgTable(
  'dating_profiles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    displayName: text('display_name').notNull(),
    age: integer('age').notNull(),
    gender: text('gender').notNull(), // 'male' | 'female'
    country: text('country').notNull().default('Zimbabwe'),
    province: text('province').notNull().default(''),
    city: text('city').notNull(),
    suburb: text('suburb').notNull(),
    whatsapp: text('whatsapp').notNull(),
    photo: text('photo').notNull(),
    childrenCount: integer('children_count'),
    hivStatus: text('hiv_status').notNull().default('Prefer not to disclose'),
    shareHivWithSubscribers: boolean('share_hiv_with_subscribers').notNull().default(false),
    description: text('description').notNull(),
    intention: text('intention').notNull().default('serious_relationship'), // 'dating' | 'serious_relationship' | 'marriage'
    termsAccepted: boolean('terms_accepted').notNull().default(false),
    approvalStatus: text('approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
    moderationReason: text('moderation_reason'),
    isVisible: boolean('is_visible').notNull().default(true),
    isSuspended: boolean('is_suspended').notNull().default(false),
    viewsCount: integer('views_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('dating_profiles_browse_idx').on(
      table.gender,
      table.approvalStatus,
      table.isVisible,
      table.isSuspended,
      table.createdAt
    ),
  ]
);

export const paymentTransactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  featureType: text('feature_type').notNull(), // 'dating_package' | 'sponsored_job' | 'sponsored_market' | 'sponsored_house'
  targetId: integer('target_id').notNull(),
  targetTitle: text('target_title').notNull(),
  planOrPackageId: integer('plan_or_package_id'),
  gateway: text('gateway').notNull(), // 'paynow' | 'paypal' | 'manual'
  amountUsd: doublePrecision('amount_usd').notNull(),
  currency: text('currency').notNull().default('USD'),
  status: text('status').notNull().default('pending'), // 'pending' | 'paid' | 'failed' | 'refunded'
  merchantReference: text('merchant_reference').notNull().unique(),
  gatewayReference: text('gateway_reference'),
  gatewayCaptureId: text('gateway_capture_id'),
  pollUrl: text('poll_url'),
  checkoutUrl: text('checkout_url'),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
  adminNote: text('admin_note'),
  refundedAmountUsd: doublePrecision('refunded_amount_usd'),
  refundReason: text('refund_reason'),
  confirmedByAdminId: integer('confirmed_by_admin_id'),
  paidAt: timestamp('paid_at'),
  refundedAt: timestamp('refunded_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const datingSubscriptions = pgTable('dating_subscriptions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  packageId: integer('package_id')
    .references(() => datingPackages.id)
    .notNull(),
  packageName: text('package_name').notNull(),
  amountUsd: doublePrecision('amount_usd').notNull(),
  selectionLimit: integer('selection_limit'), // null for 30-day unlimited
  selectionsUsed: integer('selections_used').notNull().default(0),
  isUnlimited: boolean('is_unlimited').notNull().default(false),
  status: text('status').notNull().default('active'), // 'active' | 'exhausted' | 'expired' | 'refunded'
  paymentTransactionId: integer('payment_transaction_id').references(() => paymentTransactions.id),
  startsAt: timestamp('starts_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const datingSelections = pgTable(
  'dating_selections',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subscriptionId: integer('subscription_id')
      .references(() => datingSubscriptions.id, { onDelete: 'cascade' })
      .notNull(),
    targetProfileId: integer('target_profile_id')
      .references(() => datingProfiles.id, { onDelete: 'cascade' })
      .notNull(),
    targetUserId: integer('target_user_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('dating_sel_sub_target_idx').on(table.subscriptionId, table.targetProfileId)]
);

export const datingBlocks = pgTable(
  'dating_blocks',
  {
    id: serial('id').primaryKey(),
    blockerUserId: integer('blocker_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedProfileId: integer('blocked_profile_id')
      .references(() => datingProfiles.id, { onDelete: 'cascade' })
      .notNull(),
    blockedUserId: integer('blocked_user_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('dating_blocks_pair_idx').on(table.blockerUserId, table.blockedProfileId)]
);

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  listingType: text('listing_type').notNull(), // 'job' | 'market' | 'house' | 'dating'
  listingId: integer('listing_id').notNull(),
  listingTitle: text('listing_title').notNull(),
  reporterUserId: integer('reporter_user_id'),
  reporterName: text('reporter_name').notNull(),
  reason: text('reason').notNull(),
  details: text('details'),
  status: text('status').notNull().default('open'), // 'open' | 'resolved' | 'dismissed'
  resolutionNote: text('resolution_note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    category: text('category').notNull(), // 'approval' | 'verification' | 'sponsorship' | 'account' | 'dating' | 'payment'
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notifications_user_read_idx').on(table.userId, table.isRead, table.createdAt)]
);

export const admins = pgTable('admins', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email'),
  fullName: text('full_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull(), // 'super_admin' | 'moderator' | 'user_manager' | 'sponsorship_manager'
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  tokenVersion: integer('token_version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorType: text('actor_type').notNull(), // 'user' | 'admin' | 'system'
  actorId: text('actor_id'),
  actorName: text('actor_name').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const walletTransactions = pgTable('wallet_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  adminId: integer('admin_id'),
  actorName: text('actor_name').notNull(),
  type: text('type').notNull(), // 'credit' | 'debit' | 'refund'
  amountUsd: doublePrecision('amount_usd').notNull(),
  balanceAfterUsd: doublePrecision('balance_after_usd').notNull(),
  reference: text('reference').notNull(),
  note: text('note').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export interface PostMediaAttachment {
  type: 'image' | 'video' | 'link';
  url: string;
  thumbnailUrl?: string | null;
  mimeType?: string;
  sizeBytes?: number;
  // Link preview metadata when type === 'link'
  domain?: string;
  title?: string;
  description?: string;
  image?: string | null;
  siteName?: string;
  isWhatsapp?: boolean;
}

export const socialPosts = pgTable(
  'social_posts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    authorName: text('author_name').notNull(),
    authorAvatar: text('author_avatar'),
    country: text('country').notNull().default('Zimbabwe'),
    province: text('province').notNull().default(''),
    location: text('location').notNull().default('Harare'),
    category: text('category').notNull().default('general'), // 'general' | 'community' | 'update'
    content: text('content').notNull(),
    whatsapp: text('whatsapp').notNull().default(''),
    imageUrl: text('image_url'),
    mediaJson: jsonb('media_json').$type<PostMediaAttachment[]>().notNull().default([]),
    likesCount: integer('likes_count').notNull().default(0),
    commentsCount: integer('comments_count').notNull().default(0),
    sharesCount: integer('shares_count').notNull().default(0),
    viewsCount: integer('views_count').notNull().default(0),
    isSponsored: boolean('is_sponsored').notNull().default(false),
    sponsoredUntil: timestamp('sponsored_until'),
    isApproved: boolean('is_approved').notNull().default(true),
    editedAt: timestamp('edited_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('social_posts_feed_idx').on(table.isApproved, table.createdAt),
    index('social_posts_user_idx').on(table.userId, table.createdAt),
  ]
);

export const socialLikes = pgTable(
  'social_likes',
  {
    id: serial('id').primaryKey(),
    targetType: text('target_type').notNull(), // 'social' | 'job' | 'market' | 'house' | 'single'
    targetId: integer('target_id').notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    reactionType: text('reaction_type').notNull().default('like'), // 'like' | 'love' | 'haha' | 'wow' | 'support'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('social_likes_target_user_idx').on(table.targetType, table.targetId, table.userId),
    index('social_likes_user_idx').on(table.userId),
  ]
);

export const socialComments = pgTable(
  'social_comments',
  {
    id: serial('id').primaryKey(),
    targetType: text('target_type').notNull(), // 'social' | 'job' | 'market' | 'house' | 'single'
    targetId: integer('target_id').notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    parentCommentId: integer('parent_comment_id'),
    authorName: text('author_name').notNull(),
    authorAvatar: text('author_avatar'),
    content: text('content').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('social_comments_target_idx').on(table.targetType, table.targetId, table.createdAt),
    index('social_comments_parent_idx').on(table.parentCommentId),
  ]
);

export const userFollows = pgTable(
  'user_follows',
  {
    id: serial('id').primaryKey(),
    followerUserId: integer('follower_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    followingUserId: integer('following_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_follows_pair_uidx').on(table.followerUserId, table.followingUserId),
    index('user_follows_follower_idx').on(table.followerUserId),
    index('user_follows_following_idx').on(table.followingUserId),
  ]
);

export const socialShares = pgTable(
  'social_shares',
  {
    id: serial('id').primaryKey(),
    targetType: text('target_type').notNull(),
    targetId: integer('target_id').notNull(),
    userId: integer('user_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('social_shares_target_idx').on(table.targetType, table.targetId)]
);

export const walletTopups = pgTable('wallet_topups', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  amountUsd: doublePrecision('amount_usd').notNull(),
  paymentMethod: text('payment_method').notNull(), // 'paynow' | 'paypal' | 'ecocash' | 'innbucks' | 'bank_transfer'
  reference: text('reference').notNull(),
  proofImageUrl: text('proof_image_url'),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'failed' | 'rejected'
  paymentTransactionId: integer('payment_transaction_id').references(() => paymentTransactions.id),
  note: text('note'),
  adminNote: text('admin_note'),
  reviewedByAdminId: integer('reviewed_by_admin_id'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdByAdminId: integer('created_by_admin_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminPasswordResetTokens = pgTable('admin_password_reset_tokens', {
  id: serial('id').primaryKey(),
  adminId: integer('admin_id')
    .references(() => admins.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('email_verif_tokens_user_idx').on(table.userId, table.expiresAt)]
);

export const savedListings = pgTable(
  'saved_listings',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    targetType: text('target_type').notNull(), // 'job' | 'house' | 'market' | 'social'
    targetId: integer('target_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('saved_listings_user_target_idx').on(table.userId, table.targetType, table.targetId)]
);

export const notificationDeliveryLogs = pgTable('notification_delivery_logs', {
  id: serial('id').primaryKey(),
  notificationId: integer('notification_id').references(() => notifications.id, { onDelete: 'set null' }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull(), // 'in_app' | 'email' | 'whatsapp'
  recipient: text('recipient').notNull().default(''),
  status: text('status').notNull(), // 'delivered' | 'skipped_not_configured' | 'failed'
  provider: text('provider').notNull().default('internal'),
  detail: text('detail').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mediaAssets = pgTable('media_assets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  filename: text('filename').notNull().unique(),
  originalName: text('original_name').notNull().default('upload'),
  mediaType: text('media_type').notNull(), // 'image' | 'video'
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  thumbnailUrl: text('thumbnail_url'),
  context: text('context').notNull().default('social'), // 'social' | 'listing' | 'chat'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contentViews = pgTable(
  'content_views',
  {
    id: serial('id').primaryKey(),
    targetType: text('target_type').notNull(), // 'social' | 'job' | 'market' | 'house' | 'single'
    targetId: integer('target_id').notNull(),
    viewerKey: text('viewer_key').notNull(),
    lastViewedAt: timestamp('last_viewed_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('content_views_target_viewer_idx').on(table.targetType, table.targetId, table.viewerKey)]
);

export const sponsoredCampaigns = pgTable('sponsored_campaigns', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  targetType: text('target_type').notNull().default('banner'), // 'job' | 'market' | 'house' | 'social' | 'banner'
  targetId: integer('target_id'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  imageUrl: text('image_url'),
  ctaUrl: text('cta_url'),
  ctaLabel: text('cta_label').notNull().default('Learn More'),
  country: text('country').notNull().default('All'),
  city: text('city').notNull().default('All'),
  priceUsd: doublePrecision('price_usd').notNull().default(0),
  durationDays: integer('duration_days').notNull().default(7),
  approvalStatus: text('approval_status').notNull().default('approved'), // 'pending' | 'approved' | 'rejected'
  isActive: boolean('is_active').notNull().default(true),
  startsAt: timestamp('starts_at').defaultNow().notNull(),
  endsAt: timestamp('ends_at'),
  impressionsCount: integer('impressions_count').notNull().default(0),
  clicksCount: integer('clicks_count').notNull().default(0),
  paymentTransactionId: integer('payment_transaction_id').references(() => paymentTransactions.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sponsoredEvents = pgTable(
  'sponsored_events',
  {
    id: serial('id').primaryKey(),
    campaignKey: text('campaign_key').notNull(), // e.g. 'campaign:1' | 'house:4'
    viewerKey: text('viewer_key').notNull(),
    eventType: text('event_type').notNull(), // 'impression' | 'click'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sponsored_events_viewer_idx').on(table.viewerKey, table.eventType, table.createdAt)]
);

export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: serial('id').primaryKey(),
    userOneId: integer('user_one_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userTwoId: integer('user_two_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    lastMessagePreview: text('last_message_preview').notNull().default(''),
    lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('chat_conversations_pair_idx').on(table.userOneId, table.userTwoId)]
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => chatConversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    recipientId: integer('recipient_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    originalText: text('original_text').notNull(),
    sourceLanguage: text('source_language').notNull().default('en'),
    translationsJson: jsonb('translations_json').$type<Record<string, string>>().notNull().default({}),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('chat_messages_conv_idx').on(table.conversationId, table.createdAt),
    index('chat_messages_unread_idx').on(table.recipientId, table.isRead),
  ]
);

export const translationCache = pgTable('translation_cache', {
  id: serial('id').primaryKey(),
  cacheKey: text('cache_key').notNull().unique(),
  sourceLanguage: text('source_language').notNull().default('auto'),
  targetLanguage: text('target_language').notNull(),
  translatedText: text('translated_text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const idVerificationSubmissions = pgTable(
  'id_verification_submissions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    documentType: text('document_type').notNull(), // 'national_id' | 'passport' | 'drivers_license'
    documentNumberMasked: text('document_number_masked').notNull().default(''),
    frontFileName: text('front_file_name').notNull(),
    frontMimeType: text('front_mime_type').notNull(),
    frontSizeBytes: integer('front_size_bytes').notNull(),
    backFileName: text('back_file_name'),
    backMimeType: text('back_mime_type'),
    backSizeBytes: integer('back_size_bytes'),
    selfieFileName: text('selfie_file_name'),
    selfieMimeType: text('selfie_mime_type'),
    selfieSizeBytes: integer('selfie_size_bytes'),
    notes: text('notes'),
    status: text('status').notNull().default('id_submitted'), // 'id_submitted' | 'approved' | 'rejected'
    rejectionReason: text('rejection_reason'),
    reviewedByAdminId: integer('reviewed_by_admin_id'),
    reviewedByAdminName: text('reviewed_by_admin_name'),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('id_verif_user_idx').on(table.userId, table.createdAt),
    index('id_verif_status_idx').on(table.status, table.createdAt),
  ]
);

export const verificationHistory = pgTable(
  'verification_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    eventType: text('event_type').notNull(), // 'account_pending' | 'account_approved' | 'account_rejected' | 'account_suspended' | 'account_reinstated' | 'id_submitted' | 'id_approved' | 'id_rejected' | 'paid_verified' | 'badge_granted' | 'badge_revoked'
    previousAccountStatus: text('previous_account_status'),
    newAccountStatus: text('new_account_status'),
    previousBadgeStatus: text('previous_badge_status'),
    newBadgeStatus: text('new_badge_status'),
    method: text('method'), // 'id' | 'paid' | 'admin' | null
    reason: text('reason'),
    paymentTransactionId: integer('payment_transaction_id').references(() => paymentTransactions.id, {
      onDelete: 'set null',
    }),
    idSubmissionId: integer('id_submission_id'),
    actorType: text('actor_type').notNull().default('system'), // 'user' | 'admin' | 'system'
    actorId: text('actor_id'),
    actorName: text('actor_name').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('verif_history_user_idx').on(table.userId, table.createdAt),
    index('verif_history_event_idx').on(table.eventType, table.createdAt),
  ]
);

export const usersRelations = relations(users, ({ many, one }) => ({
  jobs: many(jobs),
  marketItems: many(marketItems),
  houses: many(houses),
  socialPosts: many(socialPosts),
  sponsorshipPayments: many(sponsorshipPayments),
  paymentTransactions: many(paymentTransactions),
  walletTransactions: many(walletTransactions),
  datingSubscriptions: many(datingSubscriptions),
  datingProfile: one(datingProfiles, {
    fields: [users.id],
    references: [datingProfiles.userId],
  }),
  notifications: many(notifications),
}));

export const socialPostsRelations = relations(socialPosts, ({ one }) => ({
  author: one(users, {
    fields: [socialPosts.userId],
    references: [users.id],
  }),
}));

export const socialLikesRelations = relations(socialLikes, ({ one }) => ({
  user: one(users, {
    fields: [socialLikes.userId],
    references: [users.id],
  }),
}));

export const socialCommentsRelations = relations(socialComments, ({ one }) => ({
  user: one(users, {
    fields: [socialComments.userId],
    references: [users.id],
  }),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  author: one(users, {
    fields: [jobs.userId],
    references: [users.id],
  }),
}));

export const marketItemsRelations = relations(marketItems, ({ one }) => ({
  author: one(users, {
    fields: [marketItems.userId],
    references: [users.id],
  }),
}));

export const housesRelations = relations(houses, ({ one }) => ({
  author: one(users, {
    fields: [houses.userId],
    references: [users.id],
  }),
}));

export const sponsorshipPaymentsRelations = relations(sponsorshipPayments, ({ one }) => ({
  user: one(users, {
    fields: [sponsorshipPayments.userId],
    references: [users.id],
  }),
  plan: one(sponsorshipPlans, {
    fields: [sponsorshipPayments.planId],
    references: [sponsorshipPlans.id],
  }),
}));

export const datingProfilesRelations = relations(datingProfiles, ({ one }) => ({
  user: one(users, {
    fields: [datingProfiles.userId],
    references: [users.id],
  }),
}));

export const datingSubscriptionsRelations = relations(datingSubscriptions, ({ one, many }) => ({
  user: one(users, {
    fields: [datingSubscriptions.userId],
    references: [users.id],
  }),
  pkg: one(datingPackages, {
    fields: [datingSubscriptions.packageId],
    references: [datingPackages.id],
  }),
  selections: many(datingSelections),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));

export const walletTransactionsRelations = relations(walletTransactions, ({ one }) => ({
  user: one(users, {
    fields: [walletTransactions.userId],
    references: [users.id],
  }),
}));

export const walletTopupsRelations = relations(walletTopups, ({ one }) => ({
  user: one(users, {
    fields: [walletTopups.userId],
    references: [users.id],
  }),
}));

export const savedListingsRelations = relations(savedListings, ({ one }) => ({
  user: one(users, {
    fields: [savedListings.userId],
    references: [users.id],
  }),
}));
