// /feed.xml: the news page (changelog.md) for feed readers.
import type { APIRoute } from 'astro';
import { newsFeed } from '../lib/newsFeed';
import * as news from './changelog.md';

export const GET: APIRoute = async () =>
  new Response(newsFeed(await news.compiledContent()), { headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' } });
