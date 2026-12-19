
import type { Page } from './App';
import type { Badge, Interest } from './types/community';

export interface Author {
  communityInterests?: Interest[];
  communityBadges?: Badge[];
  id: string;
  name: string;
  avatarUrl: string;
  bio: string;
  location?: string;
  website?: string;
  joinDate?: string;
  stats?: UserStats;
  publicReadingStats?: boolean;
  publicShelfListComplete?: boolean;
  publicShelves?: PublicShelf[];
  socials?: UserSocials;
  favoriteGenres?: string[];
  followersCount?: number;
  followingCount?: number;
  isFollowing?: boolean;
}

export interface ReviewReply {
  id: string;
  content: string;
  timestamp: string;
  user: {
    id: string;
    name: string;
    avatarUrl: string;
  };
}

export interface Review {
  id: string;
  bookId: string;
  userId: string;
  user: {
    id: string;
    name: string;
    avatarUrl: string;
  };
  rating: number;
  comment: string;
  date: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  replies: ReviewReply[];
}

export interface Comment {
  id: string;
  bookId: string;
  chapterId: string;
  paragraphIndex: number | null;
  parentId: string | null;
  content: string;
  createdAt: string;
  userId: string;
  user: {
    id: string;
    name: string;
    avatarUrl: string;
  };
}

export interface Chapter {
  id: string;
  title: string;
  wordCount: number;
  content: string;
  accessLabel?: 'FULL' | 'PREVIEW' | 'SIGN_IN';
  status: 'draft' | 'scheduled' | 'published';
  editRevision?: number;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  hasUnpublishedChanges?: boolean;
  // Stats
  viewCount: number;
  likesCount: number;
  commentCount: number;
  isLiked: boolean;
  contentWarnings: ContentWarning[];
  disclaimerNote?: string;
}

export type ChapterAccess = 'FULL' | 'PREVIEW' | 'AUTH_REQUIRED';

export interface ChapterContentResult {
  bookId: string;
  bookTitle: string;
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  access: ChapterAccess;
  content: string;
  previewWordCount: number;
  fullWordCount: number;
  obfuscated?: boolean;
  obfuscationSeed?: string;
  fontFamily?: string;
}

export interface ChapterRevision {
  id: string;
  authorId: string;
  bookId: string;
  chapterId: string;
  title: string;
  content: string;
  wordCount: number;
  reason: string;
  label?: string;
  contentWarnings?: ContentWarning[];
  disclaimerNote?: string;
  plainTextPreview: string;
  createdAt: string;
}

export type AgeRating = 'ALL_AGES' | 'TEEN_13' | 'MATURE_18' | 'ADULT_21';
export type ContentWarning = 'VIOLENCE' | 'GORE' | 'STRONG_LANGUAGE' | 'SEXUAL_CONTENT' | 'ABUSE' | 'SELF_HARM' | 'SUBSTANCE_USE' | 'GRIEF' | 'DISCRIMINATION' | 'FLASHING_IMAGES' | 'OTHER';
export type StoryStatus = 'Ongoing' | 'Hiatus' | 'Completed';

export interface Book {
  id: string;
  title: string;
  author: Author;
  coverUrl: string;
  coverFileId?: string;
  rating: number;
  reviewsCount: number;
  // Stats
  viewCount: number;
  likesCount: number;
  commentCount: number;
  isLiked: boolean;

  genres: string[];
  category?: string;
  tags: string[];
  summary: string;
  chapters: Chapter[];
  studioChapterRosterIncomplete?: boolean;
  readingStatus?: StoryStatus;
  publicationStatus: 'draft' | 'published';
  publishedDate?: string;
  nextScheduledReleaseAt?: string;
  isMature: boolean;
  ageRating: AgeRating;
  ageRatingUnavailable?: boolean;
  contentWarnings: ContentWarning[];
  customDisclaimer?: string;
  isAIGenerated: boolean;
  description: string;
}

export interface UserStats {
  booksRead: number;
  chaptersRead: number;
  totalWordsRead: number;
  readingTimeMinutes: number; // Calculated on backend or frontend
  readerLevel: string; // e.g. "Novice", "Scholar"
}

export interface UserSocials {
  twitter?: string;
  instagram?: string;
  threads?: string;
}

export interface PublicShelf {
  booksUnavailable?: boolean;
  id: string; name: string; visibility: 'PUBLIC'; books: Book[];
}

export interface User {
  communityInterests?: Interest[];
  communityBadges?: Badge[];
  id: string;
  name: string;
  email: string;
  password?: string;
  avatarUrl: string;
  avatarFileId?: string;
  bio?: string;
  location?: string;
  website?: string;
  joinDate: string;
  isEmailVerified: boolean;

  stats: UserStats;
  socials: UserSocials;
  favoriteGenres: string[];

  following: string[]; // List of IDs the user follows
  followersCount?: number;
  followingCount?: number;
  library: Shelf[];
  writtenBooks?: Book[];
  hasSeenWritingDemo?: boolean;
  notificationPreferences?: NotificationPreferences;
  dateOfBirth?: string;
  allowMatureContent?: boolean;
  publicReadingStats?: boolean;
  roles?: string[];
}

export type FoundingWriterApplicationStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED';
export type FoundingWriterCompletionPeriod = 'LESS_THAN_2_MONTHS' | 'TWO_TO_FOUR_MONTHS' | 'FOUR_TO_SIX_MONTHS' | 'MORE_THAN_6_MONTHS';

export interface FoundingWriterApplicationSubmission {
  fullName: string;
  penName?: string;
  email: string;
  country: string;
  instagramProfileUrl?: string;
  genre: string;
  storyTitle: string;
  storyDescription: string;
  writingSampleUrl?: string;
  pastedWritingSample?: string;
  existingPublishingPlatform?: string;
  draftedChapterCount: number;
  plannedChapterCount: number;
  expectedCompletionPeriod: FoundingWriterCompletionPeriod;
  ageConfirmed: boolean;
  rightsConfirmed: boolean;
  completionCommitted: boolean;
  weeklyPublishingCommitted: boolean;
  earningsDisclaimerConfirmed: boolean;
  termsConfirmed: boolean;
  organizationName?: string;
  website_ref_hp?: string;
  chaptersConfirmed: boolean;
}

export interface FoundingWriterApplication extends Omit<FoundingWriterApplicationSubmission, 'organizationName'> {
  chapterFileName?: string;
  chapterFileSize?: number;
  r2FileKey?: string;
  fileUploaded?: boolean;
  id: string;
  status: FoundingWriterApplicationStatus;
  adminNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WriterAnalyticsSummary {
  uniqueReaders: number;
  views: number;
  completedReaders: number;
  completionRate: number;
  returningReaders: number;
  averageCompletion: number;
  likes: number;
  comments: number;
}

export interface WriterStoryAnalytics {
  bookId: string;
  title: string;
  coverUrl?: string;
  uniqueReaders: number;
  views: number;
  completedReaders: number;
  completionRate: number;
  likes: number;
  comments: number;
}

export interface ChapterFunnelRow {
  bookId: string;
  chapterId: string;
  title: string;
  chapterNumber: number;
  views: number;
  reachedReaders: number;
  completedReaders: number;
  completionRate: number;
  continuationRate: number;
  likes: number;
  comments: number;
}

export interface DailyTrendPoint {
  date: string;
  readers: number;
  views: number;
}

export interface AnalyticsReferrer {
  source: string;
  readers: number;
  views: number;
}

export interface ReleaseMarker {
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  publishedAt: string;
}

export interface WriterAnalytics {
  summary: WriterAnalyticsSummary;
  stories: WriterStoryAnalytics[];
  chapterFunnel: ChapterFunnelRow[];
  dailyTrend: DailyTrendPoint[];
  referrers: AnalyticsReferrer[];
  releaseMarkers: ReleaseMarker[];
}

export interface HookCard {
  bookId: string;
  chapterId: string;
  title: string;
  chapterTitle: string;
  authorId: string;
  authorName: string;
  coverUrl?: string;
  excerpt: string;
  genres: string[];
  matchedGenres: string[];
  wordCount: number;
  readingMinutes: number;
  likesCount: number;
  liked: boolean;
}

export interface HookFeedResponse {
  items: HookCard[];
  tasteGenres: string[];
  personalized: boolean;
}

export interface ReadingChallenge {
  id: string;
  title: string;
  description: string;
  metric: 'chapters' | 'minutes' | 'books';
  target: number;
  progress: number;
  progressPercent: number;
  joined: boolean;
  completed: boolean;
  joinedAt?: string;
}

export interface GenreEventStory {
  bookId: string;
  title: string;
  coverUrl?: string;
  authorId: string;
  authorName: string;
}

export interface GenreEvent {
  id: string;
  title: string;
  genre: string;
  prompt: string;
  description: string;
  startAt: string;
  endAt: string;
  timing: 'upcoming' | 'active' | 'ended';
  stories: GenreEventStory[];
}

export type ReportTargetType = 'BOOK' | 'CHAPTER' | 'COMMENT' | 'USER' | 'COMMUNITY_POST' | 'COMMUNITY_COMMENT';
export type ReportCategory = 'SPAM' | 'HARASSMENT' | 'PLAGIARISM' | 'SEXUAL_CONTENT' | 'HATE_SPEECH' | 'VIOLENCE' | 'COPYRIGHT' | 'MISINFORMATION' | 'OTHER';
export interface ContentReport {
  id: string;
  ticketNumber: string;
  targetType: ReportTargetType;
  targetId: string;
  targetTitle: string;
  category: ReportCategory;
  description: string;
  status: 'PENDING' | 'REVIEWED' | 'ACTIONED' | 'DISMISSED';
  createdAt: string;
}

export interface PassageBookmark {
  id: string; bookId: string; chapterId: string; paragraphIndex: number; quote: string; note: string; updatedAt: string;
}

export interface Shelf {
  id: string;
  name: string;
  books: LibraryBook[];
  type?: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
}

export interface LibraryBook extends Book {
  progress: number; // Percentage from 0 to 100
  addedDate: string;
}


export interface Character {
  aliases?: string[];
  descriptionVisibility?: 'PUBLIC' | 'PRIVATE';
  goalVisibility?: 'PUBLIC' | 'PRIVATE';
  spoilerDetails?: string;
  spoilerChapterId?: string;
  spoilerAvailable?: boolean;
  id: string;
  bookId: string;
  name: string;
  role: string;
  description: string;
  goal: string;
  imageUrl: string;
  imageFileId?: string;
}

export type StoryBibleKind = 'CHARACTER' | 'MOTIVATION' | 'RELATIONSHIP' | 'SECRET' | 'LORE';
export interface StoryBibleEntry {
  id: string;
  bookId: string;
  kind: StoryBibleKind;
  title: string;
  detail: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  revealChapterId?: string | null;
  characterIds: string[];
}

export interface Scene {
  kind?: 'SCENE' | 'EVENT';
  chronologyOrder?: number | null;
  id: string;
  bookId: string;
  title: string;
  description: string;
  setting: string;
  time: string;
  chapterId?: string; // Optional link to a chapter
  characterIds: string[];
}

export interface Note {
  id: string;
  bookId: string;
  chapterId?: string;
  title: string;
  content: string;
}

export type NavigateTo = (page: Page) => void;

// --- Reading Progress Types ---

export interface ChapterProgress {
  progress: number; // 0-100
  scrollPosition: number;
}

export interface BookProgress {
  overallProgress: number; // 0-100
  lastReadChapterIndex: number;
  lastReadChapterId?: string;
  lastReadScrollPosition: number;
  lastReadTimestamp?: string;
  pendingSync?: boolean;
  syncError?: boolean;
  chapters: { [chapterId: string]: ChapterProgress };
}

// --- Notification Types ---

export type NotificationType =
  | 'NEW_FOLLOWER'
  | 'NEW_COMMENT'
  | 'COMMENT_REPLY'
  | 'AUTHOR_NEW_CHAPTER'
  | 'AUTHOR_NEW_STORY'
  | 'BOOK_UPDATE'
  | 'SYSTEM_UPDATE'
  | 'COMMUNITY_COMMENT'
  | 'COMMUNITY_REPLY'
  | 'COMMUNITY_RELEASE'
  | 'CONTENT_REPORT_NOTICE';

export interface AppNotification {
  id: string;
  userId: string;
  actorId: string | null;
  type: NotificationType;
  entityType: 'USER' | 'BOOK' | 'CHAPTER' | 'SYSTEM' | 'COMMUNITY_POST';
  entityId: string;
  message: string;
  read: boolean;
  createdAt: string;
  metadata: Record<string, string>;
}

export interface NotificationPreferences {
  follows: boolean;
  comments: boolean;
  storyUpdates: boolean;
  systemAnnouncements: boolean;
}

// --- Search Types ---

export interface SearchBookResult {
  id: string;
  title: string;
  coverUrl: string;
  genres: string[];
  tags?: string[];
  summary?: string;
  description?: string;
  rating: number;
  reviewsCount?: number;
  readingStatus?: string;
  publishedDate?: string;
  score: number;
  author?: {
    id: string;
    name: string;
    avatarUrl: string;
    bio?: string;
  };
}

export interface SearchAuthorResult {
  id: string;
  name: string;
  avatarUrl: string;
  bio: string;
  followersCount: number;
  followingCount?: number;
  favoriteGenres?: string[];
}

export interface SearchAutocompleteResponse {
  incompleteResults?: boolean;
  booksIncomplete?: boolean;
  authorsIncomplete?: boolean;
  books: SearchBookResult[];
  authors: SearchAuthorResult[];
}

export interface SearchPaginatedResult<T> {
  items: T[];
  incompleteItems?: boolean;
  total: number;
  page: number;
  totalPages: number;
}

export interface SearchFullResponse {
  books?: SearchPaginatedResult<SearchBookResult>;
  authors?: SearchPaginatedResult<SearchAuthorResult>;
}
