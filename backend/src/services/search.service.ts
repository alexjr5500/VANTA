import {prioritizeLanguages,viewerContentLanguages} from './content-language-ranking';
import { prisma } from "../prisma";
import { cacheService, CACHE_KEYS, CACHE_TTL } from "./cache.service";
import { BADGE_USER_SELECT, enrichPublicUser, enrichItemAuthors } from "./public-verification";

const SEARCH_LIMIT_ALL = 5; // When searching "all" types
const SEARCH_RESULTS_CACHE_TTL = 60_000; // 1 minute

export class SearchService {
  async search(query: string, type?: string, cursor?: string, limit: number = 20) {
    // Cache search results for identical queries
    const normalizedQuery = query.trim().toLowerCase();
    const cacheKey = `search:${normalizedQuery}:${type || 'all'}:${cursor || 'none'}:${limit}`;
    
    return cacheService.getOrSet(cacheKey, async () => {
      const results: any = {};

      // SQLite's default text comparison is case-insensitive for ASCII.
      const lowerQuery = query.toLowerCase();

      // Username lookups treat a single LEADING "@" as a mention prefix, so
      // "alex" and "@alex" resolve to the same user/profile. "@" is never part
      // of a stored username, so it is stripped here before matching. @ inside
      // a query ("a@b", "foo@bar.com") is left untouched and searches without
      // "@" behave exactly as before. This also means autocomplete-style user
      // searches ("@alex") reuse the existing user lookup API unchanged.
      const userQuery = (query.startsWith("@") && query.length > 1 ? query.slice(1) : query).toLowerCase();

      if (!type || type === "users" || type === "all") {
        results.users = await prisma.user.findMany({
          where: {
            AND: [
              {
                OR: type === "users"
                  ? [
                      { username: { startsWith: userQuery } },
                      { fullName: { startsWith: userQuery } },
                    ]
                  : [
                      { username: { contains: userQuery } },
                      { fullName: { contains: userQuery } },
                    ],
              },
              { status: "ACTIVE" },
              {
                OR: [
                  { userSettings: null },
                  { userSettings: { is: { profileSearchVisibility: true, searchVisibility: true, discoverability: true } } },
                ],
              },
            ],
          },
          orderBy: { username: "asc" },
          select: {
            id: true,
            username: true,
            fullName: true,
            avatar: true,
            profile: { select: { avatarUrl: true } },
            bio: true,
            verified: true,
            premium: true,
            ...BADGE_USER_SELECT,
            _count: { select: { followers: true } },
          },
          take: type === "users" ? limit : SEARCH_LIMIT_ALL,
        });
      }

      if (!type || type === "posts" || type === "all") {
        results.posts = await prisma.post.findMany({
          where: { content: { contains: query }, moderationRemovedAt: null },
          orderBy: { createdAt: "desc" },
          take: type === "posts" ? limit : SEARCH_LIMIT_ALL,
          include: {
            author: {
              select: {
                id: true,
                username: true,
                avatar: true,
                profile: { select: { avatarUrl: true } },
                verified: true,
                ...BADGE_USER_SELECT,
              },
            },
            _count: { select: { likes: true, comments: true } },
          },
        });
      }

      if (!type || type === "communities" || type === "all") {
        results.communities = await prisma.community.findMany({
          where: {
            OR: [
              { name: { contains: query } },
              { description: { contains: query } },
            ],
          },
          take: type === "communities" ? limit : SEARCH_LIMIT_ALL,
          include: {
            owner: { select: { id: true, username: true } },
            _count: { select: { members: true, posts: true } },
          },
        });
      }

      if (!type || type === "channels" || type === "all") {
        results.channels = await prisma.channel.findMany({
          where: {
            OR: [
              { name: { contains: query } },
              { description: { contains: query } },
            ],
          },
          take: type === "channels" ? limit : SEARCH_LIMIT_ALL,
          include: {
            owner: { select: { id: true, username: true } },
            _count: { select: { members: true } },
          },
        });
      }

      if (!type || type === "streams" || type === "all") {
        results.streams = await prisma.liveStream.findMany({
          where: {
            active: true,
            moderationRemovedAt: null,
            OR: [
              { title: { contains: query } },
              { description: { contains: query } },
            ],
          },
          take: type === "streams" ? limit : SEARCH_LIMIT_ALL,
          include: {
            host: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
            category: { select: { name: true } },
          },
        });
      }

      if (!type || type === "videos" || type === "all") {
        results.videos = await prisma.video.findMany({
          where: {
            moderationRemovedAt: null,
            publishStatus: 'PUBLISHED',
            videoUrl: { not: null },
            OR: [
              { title: { contains: query } },
              { description: { contains: query } },
            ],
          },
          orderBy: { views: "desc" },
          take: type === "videos" ? limit : SEARCH_LIMIT_ALL,
          include: {
            creator: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
            _count: { select: { likes: true, comments: true } },
          },
        });
      }

      return {
        ...results,
        users: Array.isArray(results.users) ? results.users.map(enrichPublicUser) : results.users,
        posts: Array.isArray(results.posts) ? results.posts.map(enrichItemAuthors) : results.posts,
        streams: Array.isArray(results.streams) ? results.streams.map(enrichItemAuthors) : results.streams,
        videos: Array.isArray(results.videos) ? results.videos.map(enrichItemAuthors) : results.videos,
      };
    }, SEARCH_RESULTS_CACHE_TTL);
  }

  async getSuggestions(limit: number = 10) {
    return cacheService.getOrSet(CACHE_KEYS.SEARCH_SUGGESTIONS, async () => {
      const [users, streams, communities] = await Promise.all([
        prisma.user.findMany({
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true,
            username: true,
            fullName: true,
            avatar: true,
            profile: { select: { avatarUrl: true } },
            verified: true,
            ...BADGE_USER_SELECT,
            _count: { select: { followers: true } },
          },
        }),
        prisma.liveStream.findMany({
          where: { active: true, moderationRemovedAt: null },
          orderBy: { viewerCount: "desc" },
          take: limit,
          include: {
            host: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
            category: { select: { name: true } },
          },
        }),
        prisma.community.findMany({
          orderBy: { createdAt: "desc" },
          take: limit,
          include: {
            _count: { select: { members: true } },
          },
        }),
      ]);

      return { users: users.map(enrichPublicUser), streams: streams.map(enrichItemAuthors), communities };
    }, CACHE_TTL.MEDIUM);
  }

  async getTrending(limit: number = 10,userId?:string) {
    const languages=await viewerContentLanguages(userId);
    const load=async()=>{
      const [trendingPosts, trendingVideos, liveStreams] = await Promise.all([
        prisma.post.findMany({
          where: { moderationRemovedAt: null },
          orderBy: { createdAt: "desc" },
          take: limit,
          include: {
            author: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
            _count: { select: { likes: true, comments: true } },
          },
        }),
        prisma.video.findMany({
          where: { moderationRemovedAt: null, publishStatus: "PUBLISHED", videoUrl: { not: null } },
          orderBy: { views: "desc" },
          take: limit,
          include: {
            creator: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
            _count: { select: { likes: true } },
          },
        }),
        prisma.liveStream.findMany({
          where: { active: true },
          orderBy: { viewerCount: "desc" },
          take: limit,
          include: {
            host: { select: { id: true, username: true, avatar: true, profile: { select: { avatarUrl: true } } } },
          },
        }),
      ]);

      return { posts: prioritizeLanguages(trendingPosts,languages,p=>p.content).map(enrichItemAuthors), videos: prioritizeLanguages(trendingVideos,languages,v=>v.description||v.title).map(enrichItemAuthors), liveStreams: liveStreams.map(enrichItemAuthors) };
    };
    return languages.length?load():cacheService.getOrSet(CACHE_KEYS.TRENDING_SEARCHES,load,CACHE_TTL.MEDIUM);
  }
}

export const searchService = new SearchService();