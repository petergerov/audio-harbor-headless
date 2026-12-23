import type { HttpClient } from './http';
import type { BrowseItem, LibraryScope } from './types';

export interface LibraryApi {
  /**
   * Albums / artists / folders / playlists, or what is inside one (`path`: album id, artist name,
   * folder). With a `query` only what it finds, the scope's own kind by name first.
   */
  browse(scope: LibraryScope, path: string | null, query?: string): Promise<BrowseItem[]>;
}

export class HttpLibraryApi implements LibraryApi {
  constructor(private readonly http: HttpClient) {}

  async browse(scope: LibraryScope, path: string | null, query?: string): Promise<BrowseItem[]> {
    const params = new URLSearchParams({ scope });
    if (path) params.set('path', path);
    if (query) params.set('q', query);
    return (await this.http.get<{ items: BrowseItem[] }>(`/api/v1/browse?${params}`)).items;
  }
}
