import { and, eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { datingProfiles, users } from '../src/db/schema.ts';
import { isUserAccountApproved, resolveAccountApprovalStatus } from './verificationService.ts';

export type VerifiedDatingGender = 'male' | 'female';

export interface ViewerSinglesAccess {
  userId: number;
  viewerGender: VerifiedDatingGender;
  oppositeGender: VerifiedDatingGender;
  viewerProfile: typeof datingProfiles.$inferSelect;
}

export interface ViewerSinglesDenied {
  ok: false;
  reason:
    | 'no_user'
    | 'suspended_user'
    | 'opted_out'
    | 'no_profile'
    | 'underage'
    | 'suspended_profile'
    | 'rejected_profile'
    | 'invalid_gender';
  error: string;
  httpStatus: 401 | 403;
}

export type ViewerSinglesCheck =
  | ({ ok: true } & ViewerSinglesAccess)
  | ViewerSinglesDenied;

export function normalizeDatingGender(raw: unknown): VerifiedDatingGender | null {
  const g = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (g === 'male' || g === 'female') return g;
  return null;
}

export function oppositeGenderOf(gender: VerifiedDatingGender): VerifiedDatingGender {
  return gender === 'male' ? 'female' : 'male';
}

/**
 * Resolves verified adult (18+) Singles access for a member strictly from DB state.
 * Never trusts client query params, URL parameters, or body fields for viewer gender.
 */
export async function checkViewerSinglesAccess(
  userId: number | null | undefined
): Promise<ViewerSinglesCheck> {
  if (!userId || userId <= 0) {
    return {
      ok: false,
      reason: 'no_user',
      error: 'Please sign in to access the 18+ Singles section.',
      httpStatus: 401,
    };
  }

  const [[userRow], [profileRow]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(datingProfiles).where(eq(datingProfiles.userId, userId)).limit(1),
  ]);

  if (!userRow) {
    return {
      ok: false,
      reason: 'no_user',
      error: 'Account not found.',
      httpStatus: 401,
    };
  }
  const approval = resolveAccountApprovalStatus(userRow);
  if (approval === 'suspended' || userRow.accountStatus === 'suspended') {
    return {
      ok: false,
      reason: 'suspended_user',
      error: 'Your account is currently suspended.',
      httpStatus: 403,
    };
  }
  if (approval === 'rejected' || userRow.accountStatus === 'rejected') {
    return {
      ok: false,
      reason: 'suspended_user',
      error: 'Your account registration was rejected.',
      httpStatus: 403,
    };
  }
  if (!isUserAccountApproved(userRow) && !userRow.emailVerified && !userRow.isBlueVerified) {
    return {
      ok: false,
      reason: 'suspended_user',
      error: 'Please verify your email address before accessing Singles.',
      httpStatus: 403,
    };
  }
  if (userRow.datingOptIn !== 'yes') {
    return {
      ok: false,
      reason: 'opted_out',
      error: 'Confirm that you are 18+ and opt in to Singles first.',
      httpStatus: 403,
    };
  }
  if (!profileRow) {
    return {
      ok: false,
      reason: 'no_profile',
      error: 'Complete your 18+ Singles profile first.',
      httpStatus: 403,
    };
  }
  if (profileRow.isSuspended) {
    return {
      ok: false,
      reason: 'suspended_profile',
      error: 'Your dating profile is currently suspended.',
      httpStatus: 403,
    };
  }
  if (profileRow.approvalStatus === 'rejected') {
    return {
      ok: false,
      reason: 'rejected_profile',
      error: 'Your dating profile was not approved by moderation.',
      httpStatus: 403,
    };
  }
  if (!Number.isInteger(profileRow.age) || profileRow.age < 18 || !profileRow.termsAccepted) {
    return {
      ok: false,
      reason: 'underage',
      error: 'Only adults aged 18+ who accept Singles terms may access Singles.',
      httpStatus: 403,
    };
  }

  const registered = normalizeDatingGender(userRow.registeredGender);
  const profileGender = normalizeDatingGender(profileRow.gender);
  const verifiedGender = registered ?? profileGender;

  if (!verifiedGender) {
    return {
      ok: false,
      reason: 'invalid_gender',
      error: 'A valid male or female dating gender is required.',
      httpStatus: 403,
    };
  }

  if (registered && profileGender && registered !== profileGender) {
    return {
      ok: false,
      reason: 'invalid_gender',
      error: 'Your dating gender does not match your registered gender.',
      httpStatus: 403,
    };
  }

  if (!registered && profileGender) {
    await db
      .update(users)
      .set({ registeredGender: profileGender })
      .where(eq(users.id, userRow.id));
  }

  return {
    ok: true,
    userId: userRow.id,
    viewerGender: verifiedGender,
    oppositeGender: oppositeGenderOf(verifiedGender),
    viewerProfile: profileRow,
  };
}

/**
 * Verifies a specific Singles target profile is eligible & strictly opposite-gender for viewer.
 */
export async function checkTargetSingleVisibleToViewer(
  viewerUserId: number | null | undefined,
  targetProfileId: number
): Promise<
  | { ok: true; access: ViewerSinglesAccess; target: typeof datingProfiles.$inferSelect }
  | { ok: false; httpStatus: 401 | 403 | 404; error: string }
> {
  const access = await checkViewerSinglesAccess(viewerUserId);
  if (!access.ok) {
    return { ok: false, httpStatus: access.httpStatus, error: access.error };
  }

  const [row] = await db
    .select({
      profile: datingProfiles,
      ownerStatus: users.accountStatus,
      ownerApprovalStatus: users.accountApprovalStatus,
    })
    .from(datingProfiles)
    .innerJoin(users, eq(datingProfiles.userId, users.id))
    .where(and(eq(datingProfiles.id, targetProfileId)))
    .limit(1);

  if (
    !row ||
    row.profile.approvalStatus !== 'approved' ||
    !row.profile.isVisible ||
    row.profile.isSuspended ||
    row.ownerStatus !== 'active' ||
    row.ownerApprovalStatus !== 'approved' ||
    row.profile.age < 18
  ) {
    return { ok: false, httpStatus: 404, error: 'This Singles profile is unavailable.' };
  }

  if (
    row.profile.userId === access.userId ||
    row.profile.gender !== access.oppositeGender ||
    row.profile.gender === access.viewerGender
  ) {
    return {
      ok: false,
      httpStatus: 403,
      error: 'Opposite-gender visibility policy restricts viewing or interacting with this profile.',
    };
  }

  return { ok: true, access, target: row.profile };
}
