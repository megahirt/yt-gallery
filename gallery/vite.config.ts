import { existsSync, readFileSync } from 'node:fs';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { sharePage, unavailablePage } from './scripts/share-pages.mjs';

/** Serves /v/<id> in development; the build writes these pages as files. */
function sharePages(): Plugin {
	return {
		name: 'share-pages',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const id = req.url?.match(/^\/v\/([\w-]+)\/?(?:\?.*)?$/)?.[1];
				if (!id) return next();
				const file = `static/${process.env.VITE_VIDEOS_PATH || 'videos.json'}`;
				const videos: { id: string }[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
				const video = videos.find((v) => v.id === id);
				res.statusCode = video ? 200 : 404;
				res.setHeader('Content-Type', 'text/html; charset=utf-8');
				res.end(video ? sharePage(video, server.config.env.VITE_TV_API) : unavailablePage());
			});
		}
	};
}

export default defineConfig({
	plugins: [sharePages(), tailwindcss(), sveltekit()]
});
