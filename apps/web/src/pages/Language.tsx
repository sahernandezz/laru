/** Ajustes › Apariencia › Idioma: the interface in Spanish or English, kept in this browser; a change reloads the page in it. */
import { Segmented } from '../components/ui.tsx';
import { LANG, setLang, tr, type Lang } from '../lib/i18n.ts';

/* each language says its own name: whoever looks for theirs finds it whatever the page is in */
export const LanguagePick = () => <Segmented<Lang> label={tr('Idioma')} value={LANG} onChange={(l) => { if (l !== LANG) setLang(l); }} options={[{ key: 'es', label: 'Español' }, { key: 'en', label: 'English' }]} />;
