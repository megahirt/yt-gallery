export interface Thumbnail {
	url: string;
	width: number;
	height: number;
}

export interface PlaylistRef {
	id: string;
	title: string;
	/** Catalog collections only: what sort of collection it is (see `$lib/collections`). */
	kind?: string;
	description?: string;
	/** Catalog collections only: this video's place in the collection. */
	position?: number;
	/** Catalog collections only: titles it had before. */
	formerly?: string[];
}

export interface Video {
	id: string;
	url: string;
	title: string;
	description: string;
	uploadDate: string;
	tags: string[];
	privacyStatus: string;
	thumbnails: {
		high: Thumbnail | null;
		standard: Thumbnail | null;
		/** 1280×720, when YouTube has it. */
		maxres?: Thumbnail;
	};
	channelId: string;
	categoryId: string | null;
	viewCount: string;
	playlists: PlaylistRef[];
	videoDate?: string;
	duration?: string;
	/** Which site the video belongs to; each site's videos.json holds only its own. */
	site?: string;
	/** From the private catalog, when present. */
	people?: string[];
	places?: string[];
	summary?: string;
	/** How much of `videoDate` is known; a missing value means the whole day. */
	date_precision?: 'year' | 'month' | 'day';
}
