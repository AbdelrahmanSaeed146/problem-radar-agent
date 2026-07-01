/**
 * Minimal typings for the subset of the Reddit API we read.
 * We only declare fields we actually use.
 */

/** A normalized Reddit post (the fields we care about from a t3 "link"). */
export type RedditPost = {
  id: string; // e.g. "abc123"
  name: string; // fullname, e.g. "t3_abc123"
  title: string;
  selftext: string;
  url: string;
  permalink: string; // e.g. "/r/sub/comments/abc123/title/"
  subreddit: string;
  createdUtc: number; // seconds since epoch
  score: number;
  numComments: number;
  upvoteRatio?: number;
  over18: boolean;
  stickied: boolean;
};

/** Raw shape returned by Reddit for a link's data block. */
export type RawRedditPostData = {
  id: string;
  name: string;
  title: string;
  selftext?: string;
  url?: string;
  permalink: string;
  subreddit: string;
  created_utc: number;
  score?: number;
  num_comments?: number;
  upvote_ratio?: number;
  over_18?: boolean;
  stickied?: boolean;
};

export type RedditListing<T> = {
  kind: string;
  data: {
    after: string | null;
    children: Array<{ kind: string; data: T }>;
  };
};

/** Raw comment data block (t1). */
export type RawRedditCommentData = {
  body?: string;
  stickied?: boolean;
};

/** OAuth token response. */
export type RedditTokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope?: string;
};

/** Rate-limit info from response headers, when present. */
export type RedditRateLimit = {
  used?: number;
  remaining?: number;
  resetSeconds?: number;
};
