import type { CollectionKind, LibraryScope } from '../api/types';
import type { Store } from '../core/store';
import type { AlbumRef, AppState, CollectionsState, OpenCollection, SettingsPane, Tab } from '../state/appState';
import { applyRoute, isAbove, libraryDepth, parentRoute, routeKey, routeOf, type Route } from '../state/route';
import { withoutDrill } from '../state/selectors';
import type { CollectionsService } from './collectionsService';
import type { LibraryService } from './libraryService';

/** How the next screen comes in: one level deeper, one level up, another tab, or in place. */
export type Transition = 'forward' | 'back' | 'tab' | 'none';

/**
 * Shows the state's screen; `afterSwap` runs right after the new screen is in (where the scroll
 * belongs). Resolves then — with an animated transition, a frame or so later.
 */
export type Render = (transition: Transition, afterSwap?: () => void) => void | Promise<void>;

/** Where the screens can go. */
export interface Navigation {
  goTo(tab: Tab): Promise<void>;
  openCollection(kind: CollectionKind, id: string, title: string): Promise<void>;
  openPlaylist(id: string, name: string): Promise<void>;
  closeCollection(): void;
  /** Another scope's top level; what is searched for stays. */
  setLibraryScope(scope: LibraryScope): Promise<void>;
  /** One level up from the album, artist, folder or label open. */
  back(): Promise<void>;
  /** Whether there is a level to go up to. */
  canGoBack(): boolean;
  /** An album or artist found by a search shows the songs it found, as in the Mac app. */
  openAlbum(album: AlbumRef): Promise<void>;
  openArtist(name: string): Promise<void>;
  /** `above`: the folders on the way to it, when it is not inside the open one (a search hit). */
  openFolder(path: string, above?: string[]): Promise<void>;
  /** Straight to a folder on the path above the open one (0 = its library folder). */
  openFolderAt(depth: number): Promise<void>;
  /** The scope's top level (all library folders, all albums …), from any depth. */
  libraryHome(): Promise<void>;
  /** Filters the library; the caller repaints its list (the search field keeps focus). */
  search(query: string): Promise<void>;
  setSettingsPane(pane: SettingsPane): void;
  openNowPlaying(): void;
  /** Off the Deck (a swipe down): back where the user came from, else to the Catalogue. */
  leaveDeck(): void;
  /** Fresh playlists and labels, then the current screen again (after a change to them). */
  refresh(): Promise<void>;
}

/** The browser's history and scroll, as the navigator needs them. */
export interface HistoryPort {
  /** The route a reload left in the current entry, if any. */
  restored(): Route | null;
  /** A new entry for `route`; the entry left keeps `leavingScroll`. */
  push(route: Route, leavingScroll: number): void;
  replace(route: Route): void;
  back(): void;
  /** The route of the entry before the current one, when this page made it. */
  previous(): Route | null;
  /** Back / forward landed on `route`, last seen at `scroll`; `animated` when the browser animated it (a swipe). */
  onPop(listener: (route: Route, scroll: number, animated: boolean) => void): void;
  scrollY(): number;
  scrollTo(y: number, smooth?: boolean): void;
}

/** The open collection becomes `open`: its tracks stay when it is the same one, else they load. */
function withOpen(collections: CollectionsState, open: OpenCollection | null): CollectionsState {
  const same = collections.open && open && collections.open.kind === open.kind && collections.open.id === open.id;
  if (same || !open) return { ...collections, open, error: null };
  return { ...collections, open, items: [], loading: true, error: null };
}

/**
 * Moves through the app: updates the state, records it in history, renders the destination at once
 * (from memory or with placeholders) and fills it when the host answers.
 */
export class Navigator implements Navigation {
  /** Where each tab was left, so coming back to the same place keeps the scroll. */
  private readonly tabScroll = new Map<Tab, { key: string; y: number }>();

  constructor(
    private readonly store: Store<AppState>,
    private readonly library: LibraryService,
    private readonly collections: CollectionsService,
    private readonly history: HistoryPort,
    private readonly render: Render
  ) {
    history.onPop((route, scroll, animated) => void this.arrive(route, scroll, animated ? 'none' : 'back'));
  }

  /** Back to where a reload left off, and the first history entry. */
  restore(): void {
    const route = this.history.restored();
    if (route) this.store.update((state) => this.toRoute(state, route));
    this.history.replace(routeOf(this.store.get()));
  }

  async goTo(tab: Tab): Promise<void> {
    const state = this.store.get();
    // Playlists / labels are not a primary tab (iOS: Deck · Catalogue · Settings).
    // A bare "collections" destination opens Catalogue → Lists instead.
    if (tab === 'collections' && !state.collections.open) {
      await this.move(
        (s) => ({
          tab: 'library',
          collections: withOpen(s.collections, null),
          library: { ...withoutDrill(s.library), scope: 'playlists', query: '' },
        }),
        'push',
        'tab'
      );
      return;
    }
    // The tab on screen tapped again: back to its top level, or to the top of the list.
    if (tab === state.tab) {
      if (tab === 'library' && (libraryDepth(routeOf(state)) > 0 || state.library.query)) {
        await this.move((s) => ({ library: { ...withoutDrill(s.library), query: '' } }), 'push', 'back');
      } else {
        this.history.scrollTo(0, true);
      }
      return;
    }
    // Another tab: it comes back where it was left (album, folder, search).
    if (tab === 'library') void this.collections.refresh();
    await this.move((s) => ({ tab, collections: withOpen(s.collections, null) }), 'push', 'tab');
  }

  async openCollection(kind: CollectionKind, id: string, title: string): Promise<void> {
    // Playlists stay in Catalogue → Playlists; labels still use the collections drill view.
    if (kind === 'playlist') {
      await this.openPlaylist(id, title);
      return;
    }
    void this.collections.refresh();
    await this.move(
      (s) => ({ tab: 'collections', collections: withOpen(s.collections, { kind, id, title }) }),
      'push',
      'forward'
    );
  }

  async openPlaylist(id: string, name: string): Promise<void> {
    await this.move(
      (s) => ({
        tab: 'library',
        collections: withOpen(s.collections, null),
        library: {
          ...withoutDrill(s.library),
          scope: 'playlists',
          playlist: { id, name },
          // Tapped among the hits: the songs found in it. From elsewhere: all of it.
          query: s.tab === 'library' && s.library.scope === 'playlists' ? s.library.query : '',
        },
      }),
      'push',
      'forward'
    );
  }

  closeCollection(): void {
    void this.back();
  }

  async setLibraryScope(scope: LibraryScope): Promise<void> {
    // A segmented control: at a top level the entry changes; from inside an album or folder it is a
    // move of its own (back returns there).
    const drilled = libraryDepth(routeOf(this.store.get())) > 0;
    await this.move(
      (s) => ({ library: { ...withoutDrill(s.library), scope } }),
      drilled ? 'push' : 'replace',
      'none'
    );
  }

  canGoBack(): boolean {
    return parentRoute(routeOf(this.store.get())) !== null;
  }

  async back(): Promise<void> {
    const route = routeOf(this.store.get());
    const parent = parentRoute(route);
    if (!parent) return;
    // Came down from there: step back through history (its scroll comes back with it).
    const previous = this.history.previous();
    if (previous && isAbove(previous, route)) {
      this.history.back();
      return;
    }
    await this.move((s) => this.toRoute(s, parent), 'replace', 'back');
  }

  async openAlbum(album: AlbumRef): Promise<void> {
    await this.drill((s) => ({ library: { ...s.library, album } }));
  }

  async openArtist(name: string): Promise<void> {
    await this.drill((s) => ({ library: { ...s.library, artist: name } }));
  }

  async openFolder(path: string, above?: string[]): Promise<void> {
    await this.drill((s) => {
      const library = s.library;
      return {
        library: {
          ...library,
          folderStack:
            above ?? (library.folderPath ? [...library.folderStack, library.folderPath] : library.folderStack),
          folderPath: path,
          query: '',
        },
      };
    });
  }

  async openFolderAt(depth: number): Promise<void> {
    const library = this.store.get().library;
    if (!library.folderPath) return;
    const path = [...library.folderStack, library.folderPath];
    if (depth < 0 || depth >= path.length - 1) return;
    await this.move(
      (s) => ({
        library: { ...s.library, folderStack: path.slice(0, depth), folderPath: path[depth]!, query: '' },
      }),
      'push',
      'back'
    );
  }

  async libraryHome(): Promise<void> {
    if (libraryDepth(routeOf(this.store.get())) === 0) return;
    await this.move((s) => ({ library: { ...withoutDrill(s.library), query: '' } }), 'push', 'back');
  }

  /**
   * Filters the library from its top level (as the Mac and iOS remotes do). Typing inside an
   * album or folder leaves it — a new entry, so back returns there; at the top level the query
   * belongs to the entry (back from a hit returns to the hits). An empty query is the top level.
   */
  async search(query: string): Promise<void> {
    const leaving = libraryDepth(routeOf(this.store.get())) > 0;
    const leavingScroll = this.history.scrollY();
    this.store.update((state) => ({ library: { ...withoutDrill(state.library), query } }));
    const route = routeOf(this.store.get());
    if (leaving) {
      this.history.push(route, leavingScroll);
      this.history.scrollTo(0);
    } else {
      this.history.replace(route);
    }
    // Leaving a folder: its tracks do not stay under the search; typing on: the hits stay until new ones come.
    this.library.prime({ keepOnMiss: !leaving });
    await this.library.load().catch(() => undefined);
  }

  setSettingsPane(pane: SettingsPane): void {
    this.store.update({ settingsPane: pane });
    this.history.replace(routeOf(this.store.get()));
    void this.render('none');
  }

  openNowPlaying(): void {
    void this.goTo('now');
  }

  leaveDeck(): void {
    if (this.store.get().tab !== 'now') return;
    if (this.history.previous()) this.history.back();
    else void this.goTo('library');
  }

  async refresh(): Promise<void> {
    await this.collections.refresh();
    const state = this.store.get();
    if (state.tab === 'library') await this.library.load().catch(() => undefined);
    if (state.tab === 'collections' && state.collections.open) await this.collections.loadOpen().catch(() => undefined);
    // A rename or delete may have moved the open label.
    this.history.replace(routeOf(this.store.get()));
    const y = this.history.scrollY();
    await this.render('none', () => this.history.scrollTo(y));
  }

  /** One level deeper in the catalogue: a new entry, the top of the new list. */
  private drill(change: (state: AppState) => Partial<AppState>): Promise<void> {
    return this.move(change, 'push', 'forward');
  }

  /**
   * Changes the state, records it (a new entry or this one), and shows it. The scroll goes to the
   * top, or back to where a tab was left when it returns to the same place.
   */
  private async move(
    change: (state: AppState) => Partial<AppState>,
    how: 'push' | 'replace',
    transition: Transition
  ): Promise<void> {
    const before = this.store.get();
    const leavingScroll = this.history.scrollY();
    this.tabScroll.set(before.tab, { key: routeKey(routeOf(before)), y: leavingScroll });
    // Reorder ends with the screen it was on.
    this.store.update((state) => ({ ...change(state), reorder: null }));
    const after = this.store.get();
    const route = routeOf(after);
    if (how === 'push') this.history.push(route, leavingScroll);
    else this.history.replace(route);
    const memo = after.tab !== before.tab ? this.tabScroll.get(after.tab) : undefined;
    await this.show(transition, memo && memo.key === routeKey(route) ? memo.y : 0);
  }

  /** Back / forward: the route of the entry, at its scroll. */
  private async arrive(route: Route, scroll: number, transition: Transition): Promise<void> {
    this.store.update((state) => this.toRoute(state, route));
    await this.show(transition, scroll);
  }

  /**
   * Renders the state's screen at once — items from memory, or placeholders — then fills it.
   * The scroll lands once the list is tall enough for it.
   */
  private async show(transition: Transition, scroll: number): Promise<void> {
    const state = this.store.get();
    const key = routeKey(routeOf(state));
    let ready = true;
    if (state.tab === 'library') ready = this.library.prime();
    if (state.tab === 'collections') ready = !state.collections.loading;
    await this.render(transition, () => this.history.scrollTo(ready ? scroll : 0));
    try {
      if (state.tab === 'library') await this.library.load();
      else if (state.tab === 'collections') await this.collections.loadOpen();
    } catch {
      return; // The screen says why.
    }
    if (!ready && scroll && routeKey(routeOf(this.store.get())) === key) this.history.scrollTo(scroll);
  }

  private toRoute(state: AppState, route: Route): Partial<AppState> {
    return { ...applyRoute(state, route), collections: withOpen(state.collections, route.open), reorder: null };
  }
}
