import type { Resource } from 'i18next';

// Every file i18n/<lang>/<feature>.json is picked up automatically, so a feature owner only adds
// their own two files (en + tr) and never edits a shared file.
// The content of <feature>.json is placed under the key <feature>, so components write
// t('student.profile.save') (feature.screen.element) with one default namespace.

type Json = Record<string, unknown>;

const modules = import.meta.glob<Json>('./*/*.json', { eager: true, import: 'default' });

export function buildResources(files: Record<string, Json> = modules): Resource {
  const resources: Record<string, { translation: Json }> = {};
  for (const [path, content] of Object.entries(files)) {
    const match = /^\.\/([a-z]{2})\/([A-Za-z0-9_-]+)\.json$/.exec(path);
    if (!match) continue;
    const [, language, feature] = match;
    resources[language] ??= { translation: {} };
    resources[language].translation[feature] = content;
  }
  return resources;
}

export const resources = buildResources();
