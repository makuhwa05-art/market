export type TabType = 'social' | 'singles' | 'jobs' | 'houses' | 'market';
export type SocialItemType = 'social' | 'house' | 'single' | 'job' | 'market';
export type SocialCategoryFilter =
  | 'all'
  | 'general'
  | 'reels'
  | 'following'
  | 'houses'
  | 'singles'
  | 'jobs'
  | 'market';

export type FeedSortMode = 'recommended' | 'latest' | 'most_viewed' | 'popular';

export type ReactionType = 'like' | 'love' | 'haha' | 'wow' | 'support';
export type ReactionSummary = Record<ReactionType, number>;

export interface LinkPreviewData {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  siteName: string;
  isWhatsapp?: boolean;
}

export interface MediaAttachment {
  type: 'image' | 'video';
  url: string;
  thumbnailUrl?: string | null;
  mimeType?: string;
  sizeBytes?: number;
}

export interface SocialFeedItem {
  id: string;
  itemType: SocialItemType;
  targetId: number;
  authorId: number;
  authorName: string;
  authorAvatar: string | null;
  authorVerified: boolean;
  authorFollowedByMe?: boolean;
  authorFollowersCount?: number;
  country?: string;
  province?: string;
  location: string;
  categoryLabel: string;
  title: string;
  content: string;
  whatsapp?: string | null;
  whatsappUrl?: string | null;
  images: string[];
  media?: MediaAttachment[];
  linkPreview?: LinkPreviewData | null;
  createdAt: string;
  editedAt?: string | null;
  isSponsored: boolean;
  sponsoredUntil?: string | null;
  campaignKey?: string;
  ctaUrl?: string | null;
  ctaLabel?: string | null;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  viewsCount?: number;
  popularityScore?: number;
  likedByMe: boolean;
  myReaction?: ReactionType | null;
  reactionSummary?: ReactionSummary;
  savedByMe?: boolean;
  meta: {
    price?: number;
    currency?: string;
    propertyType?: string;
    bedrooms?: number;
    employer?: string;
    salary?: string;
    employmentType?: string;
    age?: number;
    gender?: string;
    intention?: string;
    childrenCount?: number | null;
    suburb?: string;
    city?: string;
    lifecycleStatus?: string;
  };
  rawItem?: JobListing | MarketListing | HouseListing;
}

export interface SocialComment {
  id: number;
  targetType: SocialItemType;
  targetId: number;
  userId: number;
  parentCommentId?: number | null;
  authorName: string;
  authorAvatar: string | null;
  authorVerified?: boolean;
  content: string;
  createdAt: string;
}

export const ZIMBABWE_LOCATIONS = [
  'Harare',
  'Bulawayo',
  'Chitungwiza',
  'Mutare',
  'Gweru',
  'Kwekwe',
  'Kadoma',
  'Masvingo',
  'Chinhoyi',
  'Victoria Falls',
  'Marondera',
  'Norton',
  'Ruwa',
  'Zvishavane',
  'Bindura',
  'Beitbridge',
  'Hwange',
  'Kariba',
  'Other Zimbabwe',
] as const;

export const DATING_COUNTRIES = [
  'Zimbabwe',
  'South Africa',
  'Botswana',
  'United Kingdom',
  'United States',
  'Canada',
  'Australia',
  'Other',
] as const;

export const RELATIONSHIP_INTENTIONS = [
  { value: 'dating', label: 'Dating' },
  { value: 'serious_relationship', label: 'Serious Relationship' },
  { value: 'marriage', label: 'Marriage' },
] as const;

export const HIV_STATUS_OPTIONS = ['Prefer not to disclose', 'Negative', 'Positive'] as const;

export const EMPLOYMENT_TYPES = [
  'Full-time',
  'Part-time',
  'Contract',
  'Casual',
  'Internship',
] as const;

export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const DEFAULT_JOB_CATEGORIES = [
  'Sales & Retail',
  'Trades & Artisans',
  'Admin & Office',
  'Driving & Logistics',
  'Tech & IT',
  'Hospitality & Catering',
  'Construction & Engineering',
  'Agriculture',
  'Healthcare & Education',
  'Domestic & Care',
] as const;

export const DEFAULT_MARKET_CATEGORIES = [
  'Electronics & Solar',
  'Phones & Computers',
  'Vehicles & Spares',
  'Services & Repairs',
  'Home & Furniture',
  'Farm & Produce',
  'Fashion & Beauty',
  'Building Materials',
  'Other',
] as const;

export const HOUSE_TYPES = [
  'All',
  'House',
  'Room',
  'Flat',
  'Apartment',
  'Cottage',
  'Commercial',
] as const;

export const HOUSE_FACILITIES = [
  'Borehole Water',
  'Solar Backup',
  'ZESA Available',
  'Walled & Gated',
  'Parking Space',
  'Wi-Fi Ready',
  'Fitted Kitchen',
  'En-suite',
  'Prepaid ZESA',
  'Security Guard',
] as const;

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'correction_requested';
export type AccountApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type VerificationBadgeStatus =
  | 'not_verified'
  | 'pending'
  | 'id_submitted'
  | 'approved'
  | 'rejected'
  | 'paid';
export type VerificationMethod = 'id' | 'paid' | 'admin';
export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'suspended';
export type AccountStatus = 'active' | 'pending' | 'rejected' | 'suspended';
export type LifecycleStatus = 'active' | 'filled' | 'sold' | 'rented' | 'expired';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  firstName?: string;
  surname?: string;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  phone: string;
  whatsapp: string;
  country?: string;
  province?: string;
  city: string;
  suburb?: string;
  locationManuallySet?: boolean;
  preferredLanguage?: string;
  autoTranslateChat?: boolean;
  bio?: string | null;
  avatar: string | null;
  datingOptIn?: 'unset' | 'yes' | 'no';
  registeredGender?: 'male' | 'female' | null;
  verificationStatus: VerificationStatus;
  verificationNote: string | null;
  verificationBadgeStatus?: VerificationBadgeStatus;
  isBlueVerified?: boolean;
  verificationMethod?: VerificationMethod | null;
  verifiedAt?: string | null;
  verificationRevokedAt?: string | null;
  verificationRevokedReason?: string | null;
  accountStatus: AccountStatus;
  accountApprovalStatus?: AccountApprovalStatus;
  accountStatusReason?: string | null;
  accountApprovedAt?: string | null;
  walletBalanceUsd?: number;
  hasPassword?: boolean;
  impersonatedBy?: { adminId: number; adminName: string } | null;
  createdAt: string;
  updatedAt?: string;
}

export interface IdVerificationSubmission {
  id: number;
  userId: number;
  documentType: 'national_id' | 'passport' | 'drivers_license' | string;
  documentNumberMasked: string;
  hasFront: boolean;
  hasBack: boolean;
  hasSelfie: boolean;
  notes: string | null;
  status: 'id_submitted' | 'approved' | 'rejected' | string;
  rejectionReason: string | null;
  reviewedByAdminId: number | null;
  reviewedByAdminName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  userFullName?: string;
  userEmail?: string;
  userPhone?: string;
  userCity?: string;
  accountApprovalStatus?: AccountApprovalStatus;
  verificationBadgeStatus?: VerificationBadgeStatus;
  isBlueVerified?: boolean;
}

export interface VerificationHistoryEntry {
  id: number;
  userId: number;
  eventType: string;
  previousAccountStatus: string | null;
  newAccountStatus: string | null;
  previousBadgeStatus: string | null;
  newBadgeStatus: string | null;
  method: string | null;
  reason: string | null;
  paymentTransactionId?: number | null;
  idSubmissionId?: number | null;
  actorType?: string;
  actorName?: string;
  userFullName?: string;
  userEmail?: string;
  createdAt: string;
}

export interface UserVerificationStatusPayload {
  accountApprovalStatus: AccountApprovalStatus;
  accountStatusReason: string | null;
  accountApprovedAt: string | null;
  badgeStatus: VerificationBadgeStatus;
  isBlueVerified: boolean;
  verificationMethod: VerificationMethod | null;
  verifiedAt: string | null;
  verificationRevokedAt: string | null;
  verificationRevokedReason: string | null;
  priceUsd: number;
  canApplyForBadge: boolean;
  latestSubmission: IdVerificationSubmission | null;
  submissions: IdVerificationSubmission[];
  paidTransactions: Array<{
    id: number;
    merchantReference: string;
    gateway: string;
    amountUsd: number;
    status: string;
    paidAt: string | null;
    createdAt: string;
  }>;
  history: VerificationHistoryEntry[];
}

export interface WalletTransaction {
  id: number;
  userId: number;
  adminId: number | null;
  actorName: string;
  type: 'credit' | 'debit' | 'refund';
  amountUsd: number;
  balanceAfterUsd: number;
  reference: string;
  note: string;
  createdAt: string;
}

export type WalletTopupMethod = 'paynow' | 'paypal';

export interface WalletTopupItem {
  id: number;
  userId: number;
  amountUsd: number;
  paymentMethod: WalletTopupMethod | string;
  gateway: 'paynow' | 'paypal' | 'manual' | string;
  reference: string;
  merchantReference: string;
  proofImageUrl: string | null;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  paymentTransactionId: number | null;
  reviewedByAdminId: number | null;
  reviewedByAdminName: string | null;
  adminNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
  currentWalletUsd?: number;
}

export interface SavedListingItem {
  id: number;
  targetType: 'job' | 'house' | 'market' | 'social';
  targetId: number;
  savedAt: string;
  title: string;
  subtitle: string;
  priceLabel: string;
  imageUrl: string | null;
  item: JobListing | HouseListing | MarketListing | SocialFeedItem;
}

export interface PublicUserProfileData {
  profile: {
    id: number;
    fullName: string;
    city: string;
    country?: string;
    bio: string | null;
    avatar: string | null;
    isVerified: boolean;
    verificationStatus: VerificationStatus;
    profileViewsCount?: number;
    followersCount?: number;
    followingCount?: number;
    followedByMe?: boolean;
    createdAt: string;
  };
  posts: SocialFeedItem[];
  jobs: JobListing[];
  houses: HouseListing[];
  marketItems: MarketListing[];
}

export interface UserDashboardData {
  overview: {
    totalSocialPosts: number;
    totalPostViews: number;
    totalListingViews: number;
    profileViews: number;
    totalWallViews: number;
    viewsLast7Days: number;
    totalLikesReceived: number;
    totalCommentsReceived: number;
    totalShares: number;
    followersCount: number;
    followingCount: number;
    activeAds: number;
    pendingAds: number;
    approvedAds: number;
    rejectedAds: number;
    activeSubscriptions: number;
    walletBalanceUsd: number;
  };
  myPosts: SocialFeedItem[];
  myJobs: JobListing[];
  myHouses: HouseListing[];
  myMarket: MarketListing[];
  mySubscriptions: DatingSubscription[];
  datingSelectionsCount: number;
  myPayments: PaymentTransaction[];
  myTopups: WalletTopupItem[];
  myWalletTransactions: WalletTransaction[];
}

export interface AdminSocialPost {
  id: number;
  userId: number;
  authorName: string;
  authorAvatar: string | null;
  country: string;
  location: string;
  category: string;
  content: string;
  images: string[];
  media: MediaAttachment[];
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  viewsCount: number;
  isSponsored: boolean;
  isApproved: boolean;
  createdAt: string;
}

export interface NotificationDeliveryLogItem {
  id: number;
  notificationId: number | null;
  userId: number;
  userName?: string;
  userEmail?: string;
  title?: string | null;
  channel: 'in_app' | 'email' | 'whatsapp' | string;
  recipient: string;
  status: 'delivered' | 'skipped_not_configured' | 'skipped' | 'failed' | string;
  provider: string;
  detail: string;
  providerResponse?: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  userId: number;
  title: string;
  message: string;
  category:
    | 'approval'
    | 'verification'
    | 'sponsorship'
    | 'account'
    | 'dating'
    | 'payment'
    | 'profile_reminder'
    | string;
  isRead: boolean;
  createdAt: string;
}

export interface JobListing {
  id: number;
  userId: number | null;
  authorUid: string;
  authorName: string;
  title: string;
  employer: string;
  description: string;
  requirements: string;
  salary: string | null;
  employmentType: string;
  category: string;
  country?: string;
  province?: string;
  location: string;
  whatsapp: string;
  whatsappUrl?: string | null;
  approvalStatus: ApprovalStatus;
  moderationReason: string | null;
  lifecycleStatus: LifecycleStatus;
  isSponsored: boolean;
  sponsoredUntil: string | null;
  viewsCount?: number;
  expiresAt: string | null;
  createdAt: string;
  isVerified?: boolean;
}

export interface MarketListing {
  id: number;
  userId: number | null;
  authorUid: string;
  authorName: string;
  title: string;
  price: number;
  currency: 'USD' | 'ZiG';
  description: string;
  category: string;
  country?: string;
  province?: string;
  location: string;
  photos: string[];
  whatsapp: string;
  whatsappUrl?: string | null;
  approvalStatus: ApprovalStatus;
  moderationReason: string | null;
  lifecycleStatus: LifecycleStatus;
  isSponsored: boolean;
  sponsoredUntil: string | null;
  viewsCount?: number;
  expiresAt: string | null;
  createdAt: string;
  isVerified?: boolean;
}

export interface HouseListing {
  id: number;
  userId: number | null;
  authorUid: string;
  authorName: string;
  propertyType: 'House' | 'Room' | 'Flat' | 'Apartment' | 'Cottage' | 'Commercial';
  title: string;
  country?: string;
  province?: string;
  suburb: string;
  city: string;
  price: number;
  bedrooms: number;
  description: string;
  facilities: string[];
  photos: string[];
  whatsapp: string;
  whatsappUrl?: string | null;
  approvalStatus: ApprovalStatus;
  moderationReason: string | null;
  lifecycleStatus: LifecycleStatus;
  isSponsored: boolean;
  sponsoredUntil: string | null;
  viewsCount?: number;
  expiresAt: string | null;
  createdAt: string;
  isVerified?: boolean;
}

export interface SponsorshipPlan {
  id: number;
  name: string;
  durationDays: number;
  priceUsd: number;
  isActive: boolean;
}

export interface SponsorshipPayment {
  id: number;
  userId: number;
  userName?: string;
  userPhone?: string;
  listingType: 'job' | 'market' | 'house';
  listingId: number;
  listingTitle: string;
  planId: number | null;
  durationDays: number;
  amountUsd: number;
  paymentMethod: string;
  paymentReference: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'expired';
  adminNote: string | null;
  startsAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface DatingPackage {
  id: number;
  slug: string;
  name: string;
  priceUsd: number;
  minSelections: number;
  maxSelections: number | null;
  durationDays: number | null;
  isUnlimited: boolean;
  description: string;
  isActive: boolean;
}

export interface DatingProfilePublic {
  id: number;
  displayName: string;
  age: number;
  gender: 'male' | 'female';
  country: string;
  city: string;
  suburb: string;
  photo: string;
  childrenCount: number | null;
  description: string;
  intention: 'dating' | 'serious_relationship' | 'marriage';
  isVerified: boolean;
  alreadyChosen: boolean;
  hivShared: boolean;
  hivStatus?: string;
  createdAt: string;
}

export interface DatingProfilePrivate {
  id: number;
  userId: number;
  displayName: string;
  age: number;
  gender: 'male' | 'female';
  country: string;
  city: string;
  suburb: string;
  whatsapp: string;
  photo: string;
  childrenCount: number | null;
  hivStatus: string;
  shareHivWithSubscribers: boolean;
  description: string;
  intention: 'dating' | 'serious_relationship' | 'marriage';
  termsAccepted: boolean;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  moderationReason: string | null;
  isVisible: boolean;
  isSuspended: boolean;
  createdAt: string;
  updatedAt: string;
  userEmail?: string;
  userFullName?: string;
  verificationStatus?: string;
  accountStatus?: string;
}

export interface DatingSubscription {
  id: number;
  userId: number;
  packageId: number;
  packageName: string;
  amountUsd: number;
  selectionLimit: number | null;
  selectionsUsed: number;
  remainingSelections: number | null;
  isUnlimited: boolean;
  status: 'active' | 'exhausted' | 'expired' | 'refunded';
  startsAt: string;
  expiresAt: string | null;
  createdAt: string;
  userName?: string;
  userEmail?: string;
}

export interface DatingSelectionItem {
  id: number;
  createdAt: string;
  profileId: number;
  displayName: string;
  age: number;
  gender: string;
  country: string;
  city: string;
  suburb: string;
  photo: string;
  intention: string;
  whatsapp: string;
  whatsappUrl?: string | null;
  isVerified: boolean;
}

export interface PaymentCapabilities {
  paynowConfigured: boolean;
  paypalConfigured: boolean;
  paypalMode?: 'live';
  paypalClientId?: string | null;
  paypalWebhookConfigured?: boolean;
  paypalLiveConfigured?: boolean;
  manualEnabled: boolean;
  walletEnabled?: boolean;
}

export interface PaymentTransaction {
  id: number;
  userId: number;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
  featureType:
    | 'dating_package'
    | 'sponsored_job'
    | 'sponsored_market'
    | 'sponsored_house'
    | 'sponsored_social'
    | 'wallet_topup'
    | 'blue_verification';
  targetId: number;
  targetTitle: string;
  planOrPackageId: number | null;
  gateway: 'paynow' | 'paypal' | 'manual' | 'wallet';
  amountUsd: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  merchantReference: string;
  gatewayReference: string | null;
  gatewayCaptureId: string | null;
  checkoutUrl: string | null;
  metadataJson: Record<string, unknown>;
  adminNote: string | null;
  refundedAmountUsd: number | null;
  refundReason: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export type LegalPageSlug = 'terms' | 'privacy' | 'cookies' | 'guidelines';

export interface LegalPageItem {
  slug: LegalPageSlug;
  title: string;
  content: string;
  updatedAt: string | null;
}

export interface SupportWhatsappConfig {
  enabled: boolean;
  number: string;
  message: string;
  link?: string;
}

export interface PlatformMeta {
  siteName?: string;
  siteTagline?: string;
  siteDescription?: string;
  siteLogo?: string | null;
  siteFavicon?: string | null;
  categories: {
    job: string[];
    market: string[];
    house: string[];
  };
  sponsorshipPlans: SponsorshipPlan[];
  datingPackages?: DatingPackage[];
  datingEnabled?: boolean;
  datingAllowHivDisclosure?: boolean;
  blueVerificationPriceUsd?: number;
  paymentCapabilities?: PaymentCapabilities;
  paymentInstructions: string;
  supportWhatsapp?: SupportWhatsappConfig;
  platformConfig?: PlatformConfigSummary;
}

export interface TierUsageLimits {
  socialPostsPerDay: number;
  maxPhotosPerPost: number;
  maxVideosPerDay: number;
  maxVideoSizeMb: number;
  maxImageSizeMb: number;
  listingSubmissionsPerDay: number;
  dailyInteractionsLimit: number;
}

export interface PlatformConfig {
  limits: {
    verified: TierUsageLimits;
    nonVerified: TierUsageLimits;
  };
  media: {
    allowedImageTypes: string[];
    allowedVideoTypes: string[];
    allowVideoUploads: boolean;
  };
  languages: {
    supported: string[];
    defaultLanguage: string;
    translationEnabled: boolean;
  };
  location: {
    autoDetectCountry: boolean;
    defaultCountry: string;
  };
  ranking: {
    defaultSort: FeedSortMode;
    likesWeight: number;
    viewsWeight: number;
    commentsWeight: number;
    sharesWeight: number;
    recencyDecayHours: number;
  };
  sponsored: {
    enabled: boolean;
    frequency: number;
    maxPerFeed: number;
    defaultPriceUsd: number;
    defaultDurationDays: number;
  };
}

export interface PlatformConfigSummary {
  supportedLanguages: string[];
  defaultLanguage: string;
  translationEnabled: boolean;
  translationConfigured: boolean;
  autoDetectCountry: boolean;
  defaultCountry: string;
  defaultSort: FeedSortMode;
  sponsoredEnabled: boolean;
  sponsoredFrequency: number;
  sponsoredMaxPerFeed: number;
  allowVideoUploads: boolean;
  allowedImageTypes: string[];
  allowedVideoTypes: string[];
}

export interface UserQuotaStatus {
  tier: 'verified' | 'non_verified';
  limits: TierUsageLimits;
  usedToday: {
    socialPosts: number;
    videos: number;
    listings: number;
    interactions: number;
  };
  remainingToday: {
    socialPosts: number;
    videos: number;
    listings: number;
    interactions: number;
  };
}

export interface SponsoredCampaignItem {
  id: number;
  userId: number | null;
  userName?: string | null;
  targetType: 'job' | 'market' | 'house' | 'social' | 'banner';
  targetId: number | null;
  title: string;
  description: string;
  imageUrl: string | null;
  ctaUrl: string | null;
  ctaLabel: string;
  country: string;
  city: string;
  priceUsd: number;
  durationDays: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  isActive: boolean;
  startsAt: string;
  endsAt: string | null;
  impressionsCount: number;
  clicksCount: number;
  createdAt: string;
}

export interface ChatConversationItem {
  id: number;
  otherUser: {
    id: number;
    fullName: string;
    avatar: string | null;
    city: string;
    country: string;
    preferredLanguage: string;
    isVerified: boolean;
  };
  lastMessagePreview: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface ChatMessageItem {
  id: number;
  conversationId: number;
  senderId: number;
  recipientId: number;
  originalText: string;
  sourceLanguage: string;
  translatedText: string | null;
  targetLanguage: string;
  translationsJson: Record<string, string>;
  isRead: boolean;
  createdAt: string;
}

export interface AdminAccount {
  id: number;
  username: string;
  email?: string | null;
  fullName: string;
  role: 'super_admin' | 'moderator' | 'user_manager' | 'sponsorship_manager';
  permissions: string[];
  isActive?: boolean;
  createdAt?: string;
}
