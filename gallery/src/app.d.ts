// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface Window {
		/** Present only inside the Android TV app. */
		HirtTV?: { voiceSearch(): void };
		/** Called by the TV app with the words the user spoke. */
		__tvVoiceResult?: (text: string) => void;
		__calls?: number;
	}
}

interface ImportMetaEnv {
	readonly VITE_PUBLISHED_VIDEOS_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

export {};
