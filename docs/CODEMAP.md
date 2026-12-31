# Plan du code (généré par `npm run codemap`, ne pas modifier à la main)

Données (`server/data/*.js`) et tests (`test/`) non listés. Ordre de chargement du client : core → device → net → session → actions → propose → media → crossword → widgets → tv-views → home → stats → ranking → nav → partage → daily → challenges → live → ranked → review → notify → landing → views → render → main.

### server/auth.js (187 l.)
Comptes joueurs (facultatifs) : connexion Discord / Google via Supabase Auth.

PROVIDERS, CACHE_MS, clip, profileOf, createAuth

### server/avatars.js (40 l.)
Images de profil : galerie maison (un emoji sur une couleur), la photo du compte Discord/Google, ou l'initiale.

AVATAR_EMOJIS, AVATAR_HUES, cleanLook, photoOf, defaultLook, lookView

### server/brand.js (8 l.)
Nom de l'app, partout à l'écran : pages, logo, manifeste, notifications, aperçus de liens et images de partage.

LOGO, APP_NAME

### server/challenges.js (317 l.)
Défis entre amis : un joueur connecté fige une série de questions et partage un lien (/?c=CODE).

CHALLENGE_ROUNDS, CHALLENGE_DURATIONS, CHALLENGE_DAYS, CHALLENGE_DEFAULTS, EXCLUDED, ALPHABET, CODE_LEN, newCode, cleanCode, playerKey, ctxOf, challengeModes, publicResult, Challenges, ChallengeRoom, startChallenge

### server/content-sync.js (44 l.)
Copie EN LECTURE du contenu du jeu dans la table Supabase « content », pour que le client puisse

ROOT, readJson, contentRows, syncContent

### server/daily.js (456 l.)
Défi du jour : le même quiz figé pour tout le monde, de minuit à minuit (heure de Paris).

DAILY_ROUNDS, DAILY_DURATION, DAILY_PARTS, NO_REPEAT_DAYS, TZ, dayFmt, dayKey, shiftDay, previousDay, nextDayAt, cellOf, CELL, gridText, recordStats, hasDb, unavailable, refreshImages, shuffleChoices, Daily, publicResult, DailyRoom, startDaily, openDaily

### server/env.js (49 l.)
Charge l'environnement, puis vérifie quelle base Supabase est visée. Importé en premier par server/index.js

ROOT, PROD_REF, wantsProd, file, dbTarget, prodGuard, refused

### server/feedback.js (92 l.)
Retours des joueurs sur une question (bouton Signaler de la liste de fin de partie, voir review.js).

ROOT, FEEDBACK_FILE, FEEDBACK_TYPES, MODERATOR_TYPES, clip, snapshot, makeFeedback, submitFeedback, feedback

FEEDBACK_TYPES : accept, wrong, remove, other

feedback : file, add, list

### server/index.js (171 l.)


__dirname, app, server, io, PUBLIC, auth, version, branded, sendIndex, siteOrigin, MANIFEST, mediaRoute, rooms, PORT, HOST

### server/legal.js (150 l.)
Pages légales, ouvertes à tous : Google les lit avant d'autoriser

esc, UPDATED, page, contactLine, privacyPage, termsPage, installLegal

### server/live.js (551 l.)
Quiz en direct, en solo : à heure fixe (heure de Paris), tout le monde reçoit les mêmes questions au même instant.

LIVE_TZ, LIVE_OPEN_MS, LIVE_MAX_PLAYERS, LIVE_REVEAL_MS, VERSUS_NEIGHBOURS, NO_REPEAT, PARTS, LIVE_FORMATS, WEEK_SLOTS, DEFAULT_SLOTS, slotTable, partsFmt, parisParts, parisTime, hmOf, dayOf, addDay, WEEKDAYS, whenOf, TEST_SLOT, eventTable, slotsOf, weekProgram, nextSlot, publicSlot, formatOf, buildLive, shuffled, hasChoices, reviewKey, liveRoundKey, LiveRoom, resultDetail, Live

LIVE_FORMATS : midi, soir, nuit, finale

DEFAULT_SLOTS : week, sat, sun

### server/lore.js (153 l.)
Lore (cote de savoir) : règles de calcul de la classée et des adversaires simulés, sans aucun accès

LORE, DAY, pCorrect, gauss, seeded, botTargets, bandOf, botProfile, duelFactor, duelScore, loreAfter, countedRounds, isSuspect, defaultTime

LORE : rounds, duration, seats, k, weights, botRd, seenDays, minCounted, band, spread, form, modeSpread, stableRd, placementGames

### server/push.js (206 l.)
Notifications du navigateur (Web Push) pour les quiz en direct.

TABLE, ACCOUNTS, SENT_KEY, MAX_ROWS, BATCH, RETRY_MS, MAX_SLOTS, PUSH_HOSTS, SLOT_ID, parisFmt, parisNow, idOf, bytes, NONE, wants, prefsOf, columnsOf, isEmpty, createPush

### server/rating.js (418 l.)
Cote des joueurs (type Glicko-2), calculée surtout contre la cote des QUESTIONS.

RATING, RATED_MODES, SCALE, DAY, ROOT, norm, questionKey, roundKey, guessOf, outcomeOf, priors, priorOf, questionStart, monthFmt, seasonOf, tierOf, publicRating, gOf, logistic, inflate, terms, glicko, questionAfter, versusScore, createRatings

RATING : start, rd, vol, tau, minRd, maxRd, placement, question, weights, versus, versusMax, minAnsweredShare, seenDays

### server/review.js (97 l.)
Liste « Revoir les questions » de fin de partie : une ligne par manche (une par grille pour les mots croisés),

challengeRepliesKey, parseJson, replyOf, wrongTexts, imageOf, crosswordItems, reviewItems

### server/room.js (1077 l.)


COUNTDOWN_MS, REVEAL_MS, ANSWER_GRACE_MS, MAX_LATENCY_COMP_MS, LOBBY_REMOVE_AFTER_MS, HOST_HANDOFF_AFTER_MS, GUESSES_SHOWN, MAX_PLAYERS, SCREEN_GRACE_MS, OPTIONS, cleanName, shortId, Room

### server/rooms.js (388 l.)
Pas de I ni O pour éviter les confusions avec 1 et 0

ALPHABET, EMPTY_ROOM_TTL_MS, PUSH_SAVES_PER_MIN, REPORTS_PER_MIN, RoomManager

### server/share-card.js (280 l.)
Dessin des images de partage « cartouche » : aperçu de lien (1200 × 630) et image de score en story

require, C, MODE_ICONS, HOOKS, LAYOUTS, TAGLINE, load, fonts, fontsOf, SPACES, glyphs, drawable, advance, measure, text, hookLines, TRACK, logoPart, logo, mascotParts, mascotSource, mascot, cartridge, icon, cell, cellGrid, svg, fmt, left, RIGHT, perched, inviteCard, PIXEL_COLORS, PIXELS, pixelArt, ANSWERS, answerKey, HOME, homeCard, scoreCard, storyCard, sharp, toPng

MODE_ICONS : quiz, vraifaux, estimation, covers, pitch, emoji, sounds, bande, crossword

HOOKS : A, B, C, D

HOME : E, G, H

### server/share.js (228 l.)
Partage : aperçus des liens (balises Open Graph posées dans la page selon l'adresse) et images dessinées

CACHE_MAX, PITCH, DEFAULT_VARIANT, LOOKUP_MS, MODE_CODES, KIND_MODES, CODE_MODES, CELL_CODES, CODE_CELLS, GRID_CELLS, secret, sign, oneOf, randomVariant, variantOf, modeOf, cellsOfGrid, scoreToken, readToken, parisWhen, headingOf, points, nameOr, withTimeout, describe, idOfQuery, esc, previewTags, installShare

### server/stats.js (224 l.)
Stats des joueurs connectés (comptes Supabase).

contentIndex, contentIdOf, INPUT_OF_KIND, answerRow, createStats, normalize, computeStats, stats

### server/steam.js (173 l.)
Profils Steam des joueurs (API Steam Web, gratuite, profils publics seulement).

API, KEY, CACHE_MS, TIMEOUT_MS, PRIVACY_URL, cache, steamEnabled, gameImage, parseProfile, call, loadProfile, ACH_GAMES, appCache, appAchievements, pool, inFlight, loadAchievements, fetchAchievements

### server/store.js (210 l.)
Stockage des soumissions des amis et des signalements ⚑ de l'hôte.

ROOT, BUCKET, supabaseBackend, localBackend, createStore, store

### server/submissions.js (158 l.)
Formulaire « Proposer » : les amis soumettent du contenu pour tous les modes (sauf mots croisés,

clip, AUDIO_TYPES, MAX_AUDIO, SUBMIT_MODES, knownGames, decodeFile, parseSubmission, limiter, reservedOk, installSubmissions

SUBMIT_MODES : quiz, vraifaux, estimation, covers, pitch, emoji, sounds

### server/games/bande.js (707 l.)
« Ta bande » : questions tirées des profils Steam liés par les joueurs du salon.

MIN_LINKED, ONCE, GROUP, shuffle, nf, hoursText, picture, linkedPlayers, bandeUnavailable, choiceRound, playerChoices, topGame, JUNK, LEGACY, familyKey, shameCandidates, shame, hours, mostHours, recent, df, dayf, pctText, rankQuestion, binge, lastPlayed, perfect, rarestOf, rarest, accountAge, steamLevel, library, gameCount, friendship, estimationAbout, totalMinutes, neverLaunched, platinums, real, figures, abandoned, dusty, outsider, onlyMine, oldestFriend, bandeRanks, bandeTop, inCommon, bandeTotal, buildBande, spreadAbout

### server/games/cover.js (91 l.)
Jaquette pixelisée : une jaquette s'affiche très pixelisée et se précise au fil du chrono.

TEXT_TRIES, PIX_COLS, PIX_LAST_AT, PIX_PREFETCH_MS, pixLevels, MAX_GUESS_LENGTH, isCorrect

### server/games/crossword.js (253 l.)
Mots croisés, partie au chrono : une seule manche, d'une durée fixe (5 à 20 min), pendant laquelle chacun

GRID_MAX, TARGET_WORDS, VALIDATE_AT, MIN_WORDS, rand, shuffle, plain, clueWords, tryLayout, finalize, makeGrid, cellsOf, GRID_POINTS, publicGrid, emptyProgress, foundCount, pointsOf, gridAt

### server/games/emoji.js (27 l.)
Le jeu en emojis : deviner un jeu à partir d'une suite d'emojis. Plus on trouve tôt, plus on marque.

### server/games/estimation.js (64 l.)
Estimation : chacun propose un nombre, le plus proche gagne.

RANK_POINTS, YEAR_SCALE, nf, formatNumber, formatValue

### server/games/fuzzy.js (148 l.)
Comparaison d'un titre tapé par un joueur avec les réponses acceptées.

LEADING_ARTICLES, AND, ROMAN, tokensOf, normalize, keys, matches, EDITION, baseTitles, SHORTCUTS, NUMBERED_SUBTITLE, shortTitles, answersFor

### server/games/index.js (610 l.)


KINDS, shuffle, pick, makeQcm, makeTf, LEADING, makeTyped, TYPED, makeEstimation, distractors, avoidSkip, remember, buildCovers, typedTitle, coverUnavailable, GAME_BY_SLUG, buildPitches, emojiGame, emojiKey, EMOJI_ITEMS, buildEmojis, titleKey, soundAsk, soundAnswers, PLATFORMS, SOUND_PROMPT, buildSounds, soundsUnavailable, buildCrosswords, MIX_PARTS, QUIZ_PARTS, GUESS_BUILD, FIXED_INPUT, QUIZ_BUILD, spoilers, mentions, spread, MIX_INPUTS, mixPartsOf, buildMix, MODES, RESERVED_MODES, allowed, modeList

PLATFORMS : console, store, brand

GUESS_BUILD : covers, pitch, emoji, sounds, bande

QUIZ_BUILD : quiz, vraifaux, estimation

MODES : quiz, vraifaux, estimation, covers, pitch, emoji, sounds, crossword, mix, bande

### server/games/naming.js (110 l.)
Réponses tapées : ce que la question demande, et ce qu'on accepte.

ASK_PROMPT, askOf, gameKey, gameAnswers, BANK, seriesAnswers, MINOR, compact, initialsOf, INITIALS, WRITINGS, note, wantsFullName

### server/games/near.js (91 l.)
« Tu es proche » : une saisie libre refusée, mais près du but. Le résultat est un simple oui / non, envoyé

COMMON, digits, words, compact, SERIES_NAMES, KNOWN, seriesIn, sharedWords, distance, typo, isNear

### server/games/pitch.js (28 l.)
Pitch mal expliqué : le résumé tordu (mais exact) d'un jeu, en une ou deux phrases.

### server/games/qcm.js (31 l.)
Question à choix (QCM 4 choix, ou Vrai/Faux à 2 choix).

### server/games/sound.js (37 l.)
Quel jeu fait ce bruit ? : un son court (pièce de Mario, « Hadouken ! »…), il faut trouver le jeu.

### server/games/typed.js (43 l.)
Question à réponse tapée (Quiz classique en « Réponse tapée »).

TEXT_TRIES, MAX_GUESS_LENGTH, isCorrect

### server/images/igdb.js (119 l.)
Fournisseur d'images IGDB (base de données de jeux de Twitch).

TOKEN_URL, API_URL, IMAGE_URL, sleep, MIN_GAP_MS, SLUG_YEAR_TOLERANCE, SEARCH_YEAR_TOLERANCE, FIELDS, quote, simplify, yearOf, igdbConfig, createIgdbProvider

### server/images/index.js (207 l.)
Bibliothèque de jaquettes : fait le lien entre la liste de jeux, un fournisseur d'images

ROOT, EXT, MIME, RETRY_MISSING_AFTER_MS, readJson, writeJson, sharpLib, loadSharp, CoverLibrary, covers

### server/images/sounds.js (141 l.)
Sons du mode « Quel jeu fait ce bruit ? ».

ROOT, FILE_RE, readJson, SoundLibrary, sounds

### server/ranked/bots.js (122 l.)
Adversaires simulés de la classée (R5.5, R5.6) : toutes leurs réponses sont préparées au lancement.

pickOne, valueFor, humanNumber, minTime, timeFor, planBot, BOT_NAMES, botName, shiftFor

### server/ranked/calibration.js (262 l.)
Calibration de nuit (R12) : un job du serveur, chaque nuit à 3 h (heure de Paris), avant la tâche

CALIBRATION, DAY, parisDay, parisHour, pct, nf, signed, duelPoints, nextShifts, duelScale, summaryText, createCalibration

CALIBRATION : hour, days, replays, minReplays, deadZone, nights, step, max, maxGames

### server/ranked/data.js (150 l.)
Lectures en base pour la classée, avec de petits caches en mémoire (une seule instance) :

DAY, PAGE, createLoreData

### server/ranked/index.js (297 l.)


QUEUE, DAY, Ranked

QUEUE : waitMs, widenEveryMs, widenBy, maxWidth, tickMs

### server/ranked/room.js (206 l.)
Partie classée à 6 places (R5, R6, R10) : les vrais joueurs ont une connexion ; fantômes et adversaires

MatchRoom, permutation

### server/ranked/series.js (332 l.)
Séries de la classée (R2 à R4) : suite figée de 12 questions, créée au niveau d'un joueur, servie 6 h

SERIES, DAY, shuffled, tick, buildCandidates, chooseRounds, SeriesBook, playOf

SERIES : parts, minEligible, openMs, maxGames, maxOpen, maxRecent, windows, purgeDays, blockDays

### public/js/actions.js (253 l.)
Actions des boutons (data-action) : créer/rejoindre, répondre, réglages de l’hôte…

getName, answer, copiedUntil, COPIED_MS, copyText, copyCode, actions

actions : rvpage, theme, create, join, leave, getapp, installhide, install, tvsheet, tvclose, tvoff, copycode, start, skip, stop, lobby, resetTotals, steamLink, steamSave, steamForget, steamHelp, steamHelpClose, noop, steamUnlink, kick, set, mixpart, answer, ban, replay, pause, login, logout, saveName, deleteAccount, resume

### public/js/challenges.js (195 l.)
Défis entre amis.

DEVICE_KEY, POTES_KEY, potes, potesDevice, potesRemember, potesLink, potesLeft, potesSettings, loadPotes, loadPote, potesTile, potesBody, poteBody, potesText, potesEnd

actions : defis, defiset, deficreate, defiopen, defiplay, defihome

### public/js/core.js (140 l.)
Utilitaires partagés : $, esc, stockage local, thème, toast, code dans l’URL.

app, esc, nf, hue, SHAPES, KIND_LABEL, kindLabel, LEVEL_LABEL, INPUT_LABEL, MIX_INPUT_LABEL, GUESS_KINDS, TYPED_KINDS, MODE_GROUPS, BRAND, APP_NAME, LOGO_HTML, ICONS, ico, MODE_ART, modeArt, store, SESSION_KEY, NAME_KEY, THEME_KEY, STEAM_KEY, AUTH_KEY, currentTheme, setTheme, themeToggle, emojiLine, toast, urlCode, setUrlCode

ICONS : tv, bulb, copy, lock, info, trophy, gamepad, phone, download, bell, calendar, swords, flame, share, user, users, chart, palette, pencil, flag, bookmark, pause, timer, clock, bot, zap, vol0, vol1, vol2, vol3, check, x, back, help, scale, target, image, chat, smile, music, grid, play, sun, live, discord, google, shuffle

MODE_ART : quiz, covers, sounds, bande

store : get, set, del

### public/js/crossword.js (252 l.)
Mots croisés : grille, saisie, envoi des mots.

CW_IDLE_MS, cw, cwCells, cwLetters, cwPlaying, cwLocked, cwFound, LETTERS, cwLabels, cwWord, cwSync, cwSetTyped, cwNext, cwChoose, cwFocus, cwWrong, cwSubmit, cwOnInput, cwGrid, cwClues, crosswordQuestion

### public/js/daily.js (179 l.)
Défi du jour.

DAILY_KEY, daily, CELL_CLASS, GRID_CELL, gridCells, prevDay, dailyMine, dailyStreak, MOCK_DAILY, mockDaily, loadDaily, cellsHtml, fmtPts, untilNext, dailyText, dailyBoard, dailyCard, dailyBody, rememberDaily, dailyProgress, dailyBar, dailyEnd

actions : dailystart, dailyhome

### public/js/device.js (110 l.)
Appareil : écran télé (/tv), app installée (PWA), vibrations.

SCREEN, TV_KEY, tv, controller, fullHint, STANDALONE, IOS, pwa, INSTALLED_KEY, INSTALLED_MSG, appInstalled, NOINSTALL_KEY, installTop, getAppBody, keepAwake, buzz, buzzedFor, buzzOnPhase

### public/js/home.js (384 l.)
Accueil et salon : pages, panneaux, profil, avatar.

WIDE_MQ, wide, ui, modeGroups, bandeFeature, HOME_TABS, homeUi, homeTab, tabButtons, tabBar, barTabs, COTE_KEY, coteCache, rankIndex, saveCote, loadHomeRating, ordinal, rankPreview, coteCard, homeComp, homePlay, settingsTags, heroCard, settingsBody, playersList, SHEETS, providerIcon, loginTop, loginButtons, legalLinks, loginBody, lookUi, lookBody, profileBody, steamProfileBlock, accountBlock

actions : tab, pickHue, pickLook

SHEETS : name, login, create, join, live, bell, week, nfask, daily, defis, defi, revue, partage, getapp, tvinfo, games, settings, howto, players, steam, scores, account, look, menu, stats, ranking, more

### public/js/landing.js (128 l.)
Écran d'accueil des nouveaux visiteurs, revu à la demande par « À propos » (menu).

WELCOME_KEY, firstVisit, landing, landingShown, ESSAI, ESSAI_MQ, essai, essaiLeft, essaiCard, LP_TILES, landingView

actions : essai, essaiagain, welcome, welcomeclose, about

### public/js/live.js (182 l.)
Quiz en direct.

live, liveTime, liveDay, LIVE_KEY, liveName, liveText, liveResult, loadLiveMine, loadLive, liveStrip, liveBody, liveResultBody, liveWait, liveEnd

actions : liveslot, livejoin, livehome

### public/js/main.js (35 l.)
Démarrage, une fois tous les scripts chargés (les tâches asynchrones ne partent qu'ici,

potesUrl, directUrl

### public/js/media.js (235 l.)
Jaquettes pixelisées, sons (« Quel jeu fait ce bruit ? »).

images, loadImage, PIX_PREFETCH_MS, drawCover, drawClearCover, coverFigure, SILENT_MP3, sfx, SFX_LATE_MS, VOLUME_KEY, sfxVolume, volumeGain, volumeSettable, setVolume, volumeIcon, audioEl, audioBlocked, unlockAudio, loadSound, stopSound, playSound, syncSound, replaySound, soundFigure, updateSoundUi

### public/js/nav.js (238 l.)
Bandeau du haut, menu du profil, ouverture/fermeture des panneaux.

BAR_PHASES, hasBar, appBar, menuBody, sheetView, sheetHtml, OVER, openSheet, dropSheet, closeSheet, onPage, leaveAsk, navSkip, navRoom, navLayers, navSync, navPop, askLeave, leaveNow, leaveOverlay

actions : navhome, sheet, sheetclose, soon, propose, go, pick, leaveok, leavecancel, toroom

### public/js/net.js (67 l.)
Connexion temps réel : socket, horloge serveur (façon NTP), send(), état global (state, pending).

socket, clock, now, shownNow, sampleClock, syncClock, send, state, pending, renderedPhase, resuming

### public/js/notify.js (386 l.)
Notifications des directs (cloches, profil) et programme de la semaine.

NOTIFY_KEY, NOTIFY_ASKED_KEY, NO_PREFS, notify, NOTIFY_OK, NOTIFY_IOS, notifyShown, notifyAllowed, hasChoices, notifyHere, notifyAway, notifyPrefs, notifyCovers, WEEK_DAYS, DAYS_TEXT, hourText, daysText, ALL_OF, DIFFICULTY, liveFormats, programLink, notifyAsk, keyBytes, notifySubscription, notifyRemember, notifyForget, notifyError, notifyFetch, notifySave, notifySync, notifyOffer, notifyAccountChanged, notifyDrop, notifyInfo, notifyWith, notifyChange, bellPrefs, bellSlot, bellButton, notifyBlocked, notifyUnblock, notifyDevice, notifyAskBody, notifyRow, capital, everyRow, formatRows, bellBody, programBody, notifySection, openDirect

actions : notifyset, notifyhere, notifyyes, notifyoff, notifybell, bell

### public/js/partage.js (162 l.)
Partage : un seul bouton « Partager », le même partout (Défi du jour, direct, défi entre amis, salon).

scoreText, resultLink, randomLetter, hookCode, withHook, shareRow, shareImages, shareImage, sendNative, sharing, openShare, shareParts, BRANDS, brand, shareBody, download

actions : partager, sharecopy, shareimage, sharesave

BRANDS : whatsapp, x, reddit, bluesky, discord, instagram

### public/js/propose.js (123 l.)
Panneau « Proposer » et saisie des réponses (rappel des essais avec ↑).

PROPOSE_PHASES, proposeButton, proposePanel, proposeOpen, openPropose, closePropose, updatePropose, recall, rememberGuess

actions : propose

### public/js/ranked.js (116 l.)
Classée 12 questions de l'onglet Lore : carte de l'accueil, file d'attente, fin de partie.

rankedUi, rankedCard, rankedQueue, seatIcon, agoText, rankedEnd, rankedStopQueue

actions : rankedstart, rankedcancel, rankedhome, rankedagain

### public/js/ranking.js (56 l.)
Classement général par cote (saison du mois en cours).

rankUi, MONTHS, seasonLabel, rankAvatar, MOCK_RANK, mockRanking, loadRanking, rankingBody, RATING_PLACEMENT

actions : ranking

### public/js/render.js (175 l.)
Rendu : morph du DOM, swipe de la correction, chronos à chaque frame.

sameNode, morphNode, morphChildren, render, SWIPE_HINT_KEY, swipeSeen, swipeHints, updateSwipe, updateTimers, frame

### public/js/review.js (208 l.)
Marque-page pendant la partie, liste « Revoir les questions » à la fin, signalement depuis la liste.

MARKS_KEY, MARKS_MAX, marks, markKey, markButton, headEnd, LISTS_KEY, revue, reviewButton, reviewData, liveList, rememberLiveList, loadReview, forgetReview, reviewRow, reviewDetail, reviewBody, report, REPORT_TYPES, PLAYER_TYPES, reportedItem, flagOverlay

actions : mark, revoir, rqtoggle, flag, flagclose, reportType, reportPick, reportSend

### public/js/session.js (209 l.)
Compte (Discord/Google), écran télé, événements du serveur, reprise de session, phase affichée.

account, PROVIDER_LABEL, accountConfig, accountRefresh, accountSync, accountPending, accountChanged, accountForget, accountLost, tvConnect, steamAutoFor, autoLinkSteam, resume, enterRoom, leaveLocal, displayPhase

### public/js/stats.js (115 l.)
Stats de joueur (Mes stats, stats d’un joueur du salon).

statsUi, fmtRating, ratingText, ratingEnd, STATS_TABS, pct, secs, openStats, showStatsTab, statsBody

actions : mystats, pstats, stab

### public/js/tv-views.js (148 l.)
Mode télé : vues de l’écran télé et du téléphone en manette.

TOUCH, tvCard, tvSheet, tvPairView, tvLobbyView, tvQuestion, tvCrossword, padQuestion

### public/js/views.js (347 l.)
Écrans de jeu par phase (views[phase]) : salon, décompte, question, correction, podium…

views

views : tvpair, tvlobby, loading, landing, home, lobby, countdown, question, reveal, end

### public/js/widgets.js (276 l.)
Morceaux d’écran partagés : pause, Steam, avatars, classements, liste des joueurs.

quitButton, isHost, pauseButton, pauseOverlay, gamePicture, aboutLine, steamHelpOpen, steamHelpOverlay, steamCard, LOOK_KEY, looks, photoOf, lookView, myLookRaw, myLook, lookOfName, avatar, myAvatar, sortedByScore, sortedByTotal, globalBoard, shownStatus, STATUS_BADGE, HINTS, guessHint, showHint, ASK_FIELD, howtoLink, howtoBody, guessBody, roster, cwRoster

STATUS_BADGE : answered, found, missed

### scripts/codemap.js (68 l.)
Plan du code généré : docs/CODEMAP.md (fichier → rôle → déclarations de premier niveau).

ROOT, OUT, DIRS, EXTRA, DECL, ACTION, describe, entry, files, order, md

### scripts/covers.js (21 l.)
Rapport des jaquettes : télécharge celles qui manquent et liste les jeux introuvables.

rows, bad, banned, yearGaps

### scripts/feedback.js (27 l.)
Affiche les retours de l'hôte enregistrés pendant les parties : npm run feedback

online, list, where

### scripts/rating-backfill.js (49 l.)
Reprise des réponses déjà en base pour la cote (à lancer une fois, après la migration 2026-11-27-cote.sql).

dry, keyOf, games, ratings, done, counted

### scripts/share.js (126 l.)
npm run share : lance le serveur (s'il ne tourne pas déjà) + un tunnel Cloudflare gratuit,

ROOT, PORT, LOCAL, children, findCloudflared, serverIsUp, waitForServer, stopAll, banner, main

### scripts/submissions.js (46 l.)
Propositions des amis : npm run submissions [-- options]

### scripts/vapid.js (25 l.)
Clés VAPID des notifications des directs : une paire par site, à faire une seule fois (en changer annule

### public/proposer.js (199 l.)
Page « Proposer » : formulaire de soumission des amis (aucune dépendance).
