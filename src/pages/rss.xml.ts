import { getCollection } from 'astro:content';
import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE_DESCRIPTION, SITE_TITLE } from '../consts';

export async function GET(context: APIContext) {
	const recipes = await getCollection('recipes');
	return rss({
		title: SITE_TITLE,
		description: SITE_DESCRIPTION,
		site: context.site!, // set in astro.config.ts
		items: recipes.map((recipe) => ({
			...recipe.data,
			link: `/receitas/${recipe.id}/`,
		})),
	});
}
