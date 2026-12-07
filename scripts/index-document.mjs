/**
 * Build the market index document for this repository.
 *
 * Kept free of I/O so it can be validated in tests and in CI without a git
 * checkout: the caller supplies the repository URL, the commit, and the clock.
 */

/** Localized text; the format requires English and accepts other languages. */
export function localized(en, zh) {
  return zh === undefined || zh === '' ? { en } : { en, zh }
}

/**
 * @param {{
 *   manifest: Record<string, any>,
 *   localeEn: { meta: { title: string, description: string } },
 *   localeZh?: { meta: { title: string, description: string } },
 *   repository: string,
 *   commit: string,
 *   now: number,
 * }} input
 * @returns {Record<string, any>} a format-1 market index
 */
export function buildIndex(input) {
  const { manifest, localeEn, localeZh, repository, commit, now } = input
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('buildIndex: commit must be a lowercase 40-hex SHA')
  }
  let parsed
  try {
    parsed = new URL(repository)
  } catch {
    throw new Error('buildIndex: repository must be an absolute https URL')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('buildIndex: repository must use https')
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error('buildIndex: repository must not carry credentials, a query, or a fragment')
  }
  // The icon must be absolute for a git index, so it is addressed through the
  // repository's raw view rather than a relative path.
  const rawIcon = parsed.host === 'github.com'
    ? `https://raw.githubusercontent.com${parsed.pathname}/main/icon.svg`
    : `${repository.replace(/\/+$/, '')}/raw/main/icon.svg`

  return {
    format: 1,
    title: localized('Chat picker', '消息挑选器'),
    description: localized(
      'Pick, export and share chat messages in DeepSeek Harness.',
      '在 DeepSeek Harness 里勾选、导出与分享对话消息。',
    ),
    plugins: [
      {
        name: manifest.name,
        title: localized(localeEn.meta.title, localeZh?.meta.title),
        description: localized(localeEn.meta.description, localeZh?.meta.description),
        icon: rawIcon,
        author: 'dsh-chat-picker contributors',
        homepage: repository,
        repository: { url: repository },
        metadata: { keywords: manifest.keywords ?? [], labels: [] },
        versions: [
          {
            version: manifest.version,
            publishTimestamp: Math.floor(now / 1000),
            source: { type: 'git', url: repository, commit },
            engines: { dsh: manifest.engines?.dsh ?? '*' },
          },
        ],
      },
    ],
  }
}
