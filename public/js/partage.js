// QuizParty — Partage : le même geste partout (Défi du jour, direct, défi entre amis, salon).
// Script classique (pas un module) : les fichiers de public/js partagent leurs déclarations, voir CLAUDE.md.
'use strict';

// « Partager » envoie une phrase courte et le lien : c'est l'aperçu du lien (server/share.js) qui porte l'image.
// « Image » donne la seule image du score (pour une story). Les deux ne partent jamais ensemble.
// Téléphone et tablette (écran tactile) : la feuille de partage du système. Ordinateur : une fenêtre de choix
// pour le lien, le presse-papiers pour l'image.

/** « Max a fait 5 957 pts. Tu fais mieux ? » puis le lien. De quel défi il s'agit (_where) : l'image le dit. */
const scoreText = (name, score, _where, url) => `${name ? `${name} a fait` : 'J’ai fait'} ${nf.format(score || 0)} pts. Tu fais mieux ?\n${url}`;
/** Lien d'un résultat : avec son jeton signé, l'aperçu montre le score. */
const resultLink = (key, token, fallback = '/') => `${location.origin}${token ? `/?${key}=${encodeURIComponent(token)}` : fallback}`;

// Accroche de l'aperçu et de l'image (server/share.js) : tirée au moment du partage, elle voyage avec le lien.
// Deux lettres : la disposition du lien général (E, G, H), puis la phrase (A à D).
const randomLetter = (letters) => letters[Math.floor(Math.random() * letters.length)];
const hookCode = () => randomLetter('EGH') + randomLetter('ABCD');
/** Le texte à partager, avec une accroche sur le lien qui le termine. */
const withHook = (text) => text.replace(/https?:\S+$/, (url) => `${url}${url.includes('?') ? '&' : '?'}a=${hookCode()}`);

/** Bouton « Partager » (text : la phrase et le lien), avec « Image » à côté quand le résultat a un jeton. */
function shareRow(text, { token, cls = 'btn primary' } = {}) {
  const button = `<button class="${cls}" data-action="partager" data-value="${esc(text)}">${ico('share')} Partager</button>`;
  if (!token) return button;
  shareImageFile(token);
  return `<div class="d-share">${button}<button class="btn ghost" data-action="shareimage" data-token="${esc(token)}" title="${TOUCH ? 'Partager' : 'Copier'} l’image du score">${ico('image')} Image</button></div>`;
}

/** Téléphone : feuille de partage du système ; ordinateur (ou navigateur sans feuille) : la fenêtre « Partager ». */
actions.partager = async (btn) => {
  const text = withHook(btn.dataset.value);
  if (TOUCH && navigator.share) {
    try { await navigator.share({ text }); return; } catch (err) { if (err?.name === 'AbortError') return; }
  }
  sharing.text = text; // une accroche par ouverture : tous les choix de la fenêtre donnent le même lien
  openSheet('partage');
};

// Fenêtre « Partager » (SHEETS.partage, home.js)
const sharing = { text: '' };
/** La phrase d'un côté, le lien qui la termine de l'autre. */
function shareParts(text) {
  const url = text.match(/https?:\S+$/)?.[0] || '';
  return { url, phrase: text.slice(0, text.length - url.length).trim() };
}
function shareBody() {
  const { url, phrase } = shareParts(sharing.text);
  const e = encodeURIComponent;
  const sites = [
    ['WhatsApp', `https://wa.me/?text=${e(sharing.text)}`],
    ['X', `https://x.com/intent/tweet?text=${e(phrase)}&url=${e(url)}`],
    ['Reddit', `https://www.reddit.com/submit?url=${e(url)}&title=${e(phrase)}`],
    ['Bluesky', `https://bsky.app/intent/compose?text=${e(sharing.text)}`],
  ];
  return `
    <button class="btn primary big" data-action="sharecopy" data-value="link">${ico('copy')} Copier le lien</button>
    <div class="share-sites">${sites.map(([name, href]) => `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${name}</a>`).join('')}<button class="btn" data-action="sharecopy" data-value="discord">Discord</button></div>
    <p class="sh-note">Discord : le message est copié, il ne reste qu’à le coller.</p>`;
}
/** « Copier le lien » : le lien seul. Discord (pas d'adresse de partage) : la phrase et le lien. */
actions.sharecopy = async (btn) => {
  const discord = btn.dataset.value === 'discord';
  const copied = discord ? sharing.text : shareParts(sharing.text).url;
  try { await copyText(copied); } catch { return toast(copied); }
  closeSheet();
  toast(discord ? 'Copié : colle-le dans Discord' : 'Lien copié : colle-le à tes amis !');
};

// Image de score (format story) : chargée dès que son bouton s'affiche, pour qu'elle parte au toucher.
// Une fois partagée, la suivante tire une autre accroche.
const shareImages = new Map(); // jeton → Promise<File | null>
const loadedImages = new Set(); // jetons dont l'image est arrivée
function shareImageFile(token) {
  if (!shareImages.has(token)) {
    shareImages.set(token, fetch(`/partage/story/${encodeURIComponent(token)}.png?a=${hookCode()}`)
      .then(async (r) => {
        if (!r.ok) return null;
        const file = new File([await r.blob()], `${APP_NAME.toLowerCase()}-score.png`, { type: 'image/png' });
        loadedImages.add(token);
        return file;
      })
      .catch(() => null));
  }
  return shareImages.get(token);
}
/** Oublie l'image (partagée ou ratée) : la suivante sera rechargée. */
function dropShareImage(token) {
  shareImages.delete(token);
  loadedImages.delete(token);
}
/** Lien de téléchargement d'un fichier, à toucher dans un message ou à déclencher soi-même. */
function fileLink(file, label = '') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.textContent = label;
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return a;
}
/**
 * L'image seule. Téléphone : feuille de partage du système. Ordinateur : presse-papiers, avec « Télécharger »
 * dans le message. Quand le navigateur refuse l'un ou l'autre (http local…) : téléchargée.
 */
actions.shareimage = async (btn) => {
  const { token } = btn.dataset;
  const wasLoaded = loadedImages.has(token);
  const loading = shareImageFile(token);
  const next = () => { dropShareImage(token); shareImageFile(token); }; // chargée tout de suite, prête au prochain toucher
  if (!TOUCH && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      // L'écriture part dans le geste, avec une promesse : Safari l'exige
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': loading.then((f) => f || Promise.reject(new Error('image'))) })]);
      const file = await loading;
      next();
      return toast('Image copiée : colle-la où tu veux', fileLink(file, 'Télécharger'));
    } catch { /* refusé : on la télécharge */ }
  }
  const file = await loading;
  if (!file) {
    dropShareImage(token);
    return toast('Image indisponible, réessaie dans un instant');
  }
  if (TOUCH && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return next();
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'InvalidStateError') return; // fermée, ou déjà ouverte
      // Image arrivée trop longtemps après le toucher (iPhone) : elle est prête pour le suivant
      if (err?.name === 'NotAllowedError' && !wasLoaded) return toast('Image prête : touche encore « Image »');
    }
  }
  next();
  fileLink(file).click();
  toast('Image téléchargée');
};
