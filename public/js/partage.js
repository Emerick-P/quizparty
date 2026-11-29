// QuizParty — Partage : un seul bouton « Partager », le même partout (Défi du jour, direct, défi entre amis, salon).
// Script classique (pas un module) : les fichiers de public/js partagent leurs déclarations, voir CLAUDE.md.
'use strict';

// Téléphone et tablette (écran tactile) : la feuille de partage du système reçoit ensemble l'image du score,
// la phrase et le lien (la phrase et le lien seuls si elle refuse les fichiers). Ordinateur : la fenêtre
// « Partager », avec l'aperçu de l'image, le lien, l'image à copier ou télécharger, et les plateformes.

/** « Max a fait 5 957 pts. Tu fais mieux ? » puis le lien. De quel défi il s'agit (_where) : l'image le dit. */
const scoreText = (name, score, _where, url) => `${name ? `${name} a fait` : 'J’ai fait'} ${nf.format(score || 0)} pts. Tu fais mieux ?\n${url}`;
/** Lien d'un résultat : avec son jeton signé, l'aperçu montre le score. */
const resultLink = (key, token, fallback = '/') => `${location.origin}${token ? `/?${key}=${encodeURIComponent(token)}` : fallback}`;

// Accroche de l'aperçu et de l'image (server/share.js) : tirée au moment du partage, elle voyage avec le lien.
// Deux lettres : la disposition du lien général (E, G, H), puis la phrase (A à D).
const randomLetter = (letters) => letters[Math.floor(Math.random() * letters.length)];
const hookCode = () => randomLetter('EGH') + randomLetter('ABCD');
/** Le texte à partager, avec une accroche sur le lien qui le termine (la même que sur l'image jointe). */
const withHook = (text, code = hookCode()) => text.replace(/https?:\S+$/, (url) => `${url}${url.includes('?') ? '&' : '?'}a=${code}`);

/** Bouton « Partager » (text : la phrase et le lien). Avec un jeton, l'image du score part avec. */
function shareRow(text, { token, cls = 'btn primary' } = {}) {
  if (token) shareImage(token); // chargée dès que le bouton s'affiche, pour qu'elle parte au toucher
  return `<button class="${cls}" data-action="partager" data-value="${esc(text)}" data-token="${esc(token || '')}">${ico('share')} Partager</button>`;
}

// Image de score (format story). Une fois partagée, la suivante tire une autre accroche.
const shareImages = new Map(); // jeton → { code, file (une fois arrivée), ready: Promise<File | null> }
function shareImage(token) {
  let image = shareImages.get(token);
  if (!image) {
    image = { code: hookCode(), file: null };
    image.ready = fetch(`/partage/story/${encodeURIComponent(token)}.png?a=${image.code}`)
      .then(async (r) => {
        if (r.ok) image.file = new File([await r.blob()], `${APP_NAME.toLowerCase()}-score.png`, { type: 'image/png' });
        return image.file;
      })
      .catch(() => null);
    shareImages.set(token, image);
  }
  return image;
}

actions.partager = async (btn) => {
  const { value, token } = btn.dataset;
  const image = token ? shareImage(token) : null;
  const text = withHook(value, image?.code);
  if (TOUCH && navigator.share) return sendNative(text, token, image);
  openShare(text, token, image);
};

/** Feuille de partage du système. Si elle échoue, la fenêtre « Partager » prend le relais. */
async function sendNative(text, token, image) {
  const late = image && !image.file;
  // Image déjà là : aucune attente, le partage part dans le geste (l'iPhone l'exige)
  const file = image ? image.file || await image.ready : null;
  if (image && !file) shareImages.delete(token); // ratée : à recharger
  const files = file && navigator.canShare?.({ files: [file], text }) ? [file] : null;
  try {
    await navigator.share(files ? { files, text } : { text });
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'InvalidStateError') return; // fermée, ou déjà ouverte
    // Image arrivée trop longtemps après le toucher : elle est prête pour le suivant
    if (err?.name === 'NotAllowedError' && late && file) return toast('Image prête : touche encore « Partager »');
    return openShare(text, token, image);
  }
  if (image) { shareImages.delete(token); shareImage(token); } // la suivante est chargée tout de suite
}

// Fenêtre « Partager » (SHEETS.partage, home.js)
const sharing = { text: '', image: null, src: '', failed: false };
function openShare(text, token, image) {
  if (sharing.src) URL.revokeObjectURL(sharing.src);
  Object.assign(sharing, { text, image, src: '', failed: false });
  shareImages.delete(token); // la fenêtre garde la sienne ; la suivante tire une autre accroche
  openSheet('partage');
  image?.ready.then((file) => {
    if (sharing.image !== image) return;
    if (file) sharing.src = URL.createObjectURL(file);
    else { sharing.failed = true; shareImages.delete(token); }
    render();
  });
}

/** La phrase d'un côté, le lien qui la termine de l'autre. */
function shareParts(text) {
  const url = text.match(/https?:\S+$/)?.[0] || '';
  return { url, phrase: text.slice(0, text.length - url.length).trim() };
}

// Marques des plateformes, d'une seule couleur (celle du texte), pour les seuls boutons qui y mènent.
const BRANDS = {
  whatsapp: '<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M3 21l1.5-4.6A9 9 0 1 1 7.7 19.6z"/><path d="M8.9 7.4c.3 0 .6 0 .8.5l.8 1.9c.1.3 0 .5-.2.7l-.5.6c.8 1.5 2 2.7 3.6 3.4l.6-.8c.2-.2.4-.3.7-.2l1.8.9c.3.1.4.3.4.6-.1 1.2-1.3 1.9-2.4 1.9-3.4-.1-7.3-4-7.3-6.9 0-1.2.7-2.2 1.7-2.6z"/>',
  x: '<path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z"/>',
  reddit: '<circle cx="4.1" cy="11.8" r="2.3"/><circle cx="19.9" cy="11.8" r="2.3"/><path d="M3.8 15a8.2 6.3 0 1 0 16.4 0a8.2 6.3 0 1 0-16.4 0zM7.3 13.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM13.7 13.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM8.2 17.2q3.8 3 7.6 0l-.7-.8q-3.1 2.2-6.2 0z"/><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M12 8.8l1.3-5.3 4 .9"/><circle cx="18.5" cy="4.6" r="1.8"/>',
  bluesky: '<path d="M12 11.4C10.9 9.2 7.9 5.2 5.100 3.600 3 2.4 2 3 2 5.100c0 .9.4 5.100.7 6 .8 2.700 3.400 3.400 5.800 3-4.100.7-5.100 3-2.900 5.300 4.200 4.300 6-1.100 6.400-2.500.4 1.400 2.200 6.800 6.400 2.500 2.200-2.300 1.200-4.600-2.900-5.300 2.4.4 5-.3 5.800-3 .3-.9.700-5.100.700-6 0-2.100-1-2.700-3.100-1.500-2.800 1.600-5.800 5.600-6.900 7.8z"/>',
  discord: '<path d="M8.500 4.800C6.9 5.1 5.4 5.6 4.100 6.4 2.200 9.400 1.5 12.800 1.8 16.700c1.600 1.200 3.400 2.1 5.300 2.600l1.2-1.9c-.7-.2-1.300-.5-1.900-.9l.5-.4c3.300 1.6 6.900 1.6 10.200 0l.5.4c-.6.4-1.200.7-1.9.9l1.2 1.9c1.900-.5 3.7-1.4 5.3-2.6.3-3.9-.4-7.3-2.3-10.3-1.3-.8-2.800-1.3-4.400-1.6l-.6 1.2c-1.900-.3-3.9-.3-5.8 0zM6.900 12.600a1.7 1.9 0 1 0 3.4 0a1.7 1.9 0 1 0-3.4 0zM13.7 12.600a1.7 1.9 0 1 0 3.4 0a1.7 1.9 0 1 0-3.4 0z"/>',
  instagram: '<g fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5.500"/><circle cx="12" cy="12" r="4.2"/></g><circle cx="17.3" cy="6.7" r="1.3"/>',
};
const brand = (name) => `<svg class="sh-brand" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">${BRANDS[name]}</svg>`;

function shareBody() {
  const { url, phrase } = shareParts(sharing.text);
  const e = encodeURIComponent;
  const image = sharing.image && !sharing.failed;
  const off = sharing.src ? '' : 'disabled';
  const link = (id, name, href) => `<a class="share-tile" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${brand(id)}<span>${name}</span></a>`;
  const tile = (id, name, attrs) => `<button class="share-tile" ${attrs}>${brand(id)}<span>${name}</span></button>`;
  const preview = sharing.src
    ? `<img class="share-preview" src="${esc(sharing.src)}" alt="Image de ton score">`
    : '<div class="share-preview wait">Image en préparation…</div>';
  return `<div class="share-box ${image ? 'with-image' : ''}">
    ${image ? preview : ''}
    <div class="share-choices">
      <button class="btn primary big" data-action="sharecopy" data-value="link">${ico('copy')} Copier le lien</button>
      ${image ? `<div class="share-image"><button class="btn" data-action="shareimage" ${off}>${ico('image')} Copier l’image</button><button class="btn" data-action="sharesave" ${off}>${ico('download')} Télécharger</button></div>` : ''}
      ${sharing.failed ? '<p class="sh-note">Image indisponible : le lien se partage quand même.</p>' : ''}
      <div class="share-sites">
        ${link('whatsapp', 'WhatsApp', `https://wa.me/?text=${e(sharing.text)}`)}
        ${tile('discord', 'Discord', 'data-action="sharecopy" data-value="discord"')}
        ${image ? tile('instagram', 'Instagram', `data-action="sharesave" data-value="instagram" ${off}`) : ''}
        ${link('x', 'X', `https://x.com/intent/tweet?text=${e(phrase)}&url=${e(url)}`)}
        ${link('reddit', 'Reddit', `https://www.reddit.com/submit?url=${e(url)}&title=${e(phrase)}`)}
        ${link('bluesky', 'Bluesky', `https://bsky.app/intent/compose?text=${e(sharing.text)}`)}
      </div>
    </div>
  </div>`;
}
/** « Copier le lien » : le lien seul. Discord (pas d'adresse de partage) : la phrase et le lien. */
actions.sharecopy = async (btn) => {
  const discord = btn.dataset.value === 'discord';
  const copied = discord ? sharing.text : shareParts(sharing.text).url;
  try { await copyText(copied); } catch { return toast(copied); }
  toast(discord ? 'Message copié : colle-le dans Discord' : 'Lien copié : colle-le à tes amis !');
};
/** Lance le téléchargement d'un fichier. */
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
actions.shareimage = async () => {
  const file = sharing.image?.file;
  if (!file) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]);
  } catch { // navigateur qui refuse, ou http local
    download(file);
    return toast('Copie impossible ici : image téléchargée');
  }
  toast('Image copiée : colle-la où tu veux');
};
/** « Télécharger », et Instagram : pas d'adresse de partage sur le web, on enregistre l'image à publier. */
actions.sharesave = (btn) => {
  const file = sharing.image?.file;
  if (!file) return;
  download(file);
  toast(btn.dataset.value === 'instagram' ? 'Image enregistrée, publie-la depuis Instagram' : 'Image téléchargée');
};
