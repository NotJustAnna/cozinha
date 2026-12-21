export const SITE_TITLE = 'Cozinha';
export const SITE_DESCRIPTION = 'Receitas da minha cozinha';

/** The site's sections, in the header. */
export const SECTIONS = [
	{ href: '/receitas/', label: 'Receitas' },
	{ href: '/combinacoes/', label: 'Combinações' },
];

export const CATEGORIES = ['Doces', 'Pratos Principais', 'Pães', 'Acompanhamentos'] as const;
export type Category = (typeof CATEGORIES)[number];

/** How each category shows: its design-system hue, a sentence-case label and an anchor. */
export const CATEGORY: Record<Category, { hue: string; label: string; id: string }> = {
	'Pratos Principais': { hue: 'chili', label: 'Pratos principais', id: 'pratos-principais' },
	Acompanhamentos: { hue: 'lichen', label: 'Acompanhamentos', id: 'acompanhamentos' },
	Pães: { hue: 'amber', label: 'Pães', id: 'paes' },
	Doces: { hue: 'heather', label: 'Doces', id: 'doces' },
};

/** The order the home page lists them in: a meal, then bread, then dessert. */
export const CATEGORY_ORDER: Category[] = ['Pratos Principais', 'Acompanhamentos', 'Pães', 'Doces'];
