/** The flags of config/feature-flags.env, put in by vite.config.ts at build time. */
declare const __FEATURE_FLAGS__: Record<string, string> | undefined;

const FLAGS: Record<string, string> = typeof __FEATURE_FLAGS__ === 'undefined' ? {} : __FEATURE_FLAGS__;

export type FeatureFlag =
  | 'FEATURE_READ_TICKS'
  | 'FEATURE_TYPING_INDICATOR'
  | 'FEATURE_PRESENCE'
  | 'FEATURE_MESSAGE_REPLIES'
  | 'FEATURE_MESSAGE_REACTIONS'
  | 'FEATURE_CHAT_SEARCH'
  | 'FEATURE_GROUP_MUTE_ARCHIVE'
  | 'FEATURE_CALL_HISTORY'
  | 'FEATURE_PROFILE_PHOTO'
  | 'FEATURE_CHAT_PHOTOS'
  | 'FEATURE_CHAT_FILES'
  | 'FEATURE_VOICE_MESSAGES'
  | 'FEATURE_POLLS'
  | 'FEATURE_FORWARD_MESSAGE'
  | 'FEATURE_EDIT_MESSAGE'
  | 'FEATURE_PIN_MESSAGE'
  | 'FEATURE_EXPENSE_CARDS'
  | 'FEATURE_EVENT_CARDS'
  | 'FEATURE_PAYMENT_CARDS'
  | 'FEATURE_DIRECT_CARDS'
  | 'FEATURE_CALL_MESSAGES'
  | 'FEATURE_CALL_MEMBERS'
  | 'FEATURE_EVENT_PLACES'
  | 'FEATURE_SHARED_MEDIA'
  | 'FEATURE_DIRECT_CHAT_MUTE'
  | 'FEATURE_ONLINE_PAYMENTS'
  | 'FEATURE_CONTACTS'
  | 'FEATURE_USER_BLOCKS'
  | 'FEATURE_DIRECT_CALLS'
  | 'FEATURE_DIRECT_CHAT'
  | 'FEATURE_ACTIVE_SESSIONS'
  | 'FEATURE_LAST_SEEN_PRIVACY';

export function isFlagOn(flag: FeatureFlag, flags: Record<string, string> = FLAGS): boolean {
  return flags[flag] === 'true';
}
