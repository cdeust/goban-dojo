import { AnimatePresence, motion } from 'motion/react';
import { unlockAudio } from '../replay/sound.ts';
import { useStore } from '../state/store.ts';
import { AccountControls } from './AccountControls.tsx';

const rise = {
  hidden: { opacity: 0, y: 18 },
  shown: { opacity: 1, y: 0, transition: { duration: 1.1, ease: [0.2, 0.7, 0.2, 1] as const } },
};

/** Écran d'ouverture : le titre, puis l’entrée dans le dojo. */
export function Intro() {
  const entered = useStore((s) => s.entered);
  const status = useStore((s) => s.status);
  const dataset = useStore((s) => s.dataset);
  const enter = useStore((s) => s.enter);
  const historical = dataset?.games.filter((game) => !game.imported) ?? [];
  const games = historical.length;
  const moves = historical.reduce((sum, g) => sum + g.moves.length / 3, 0);

  return (
    <AnimatePresence>
      {!entered && (
        <motion.section
          className="intro"
          aria-labelledby="intro-title"
          initial="hidden"
          animate="shown"
          exit={{ opacity: 0, transition: { duration: 1.2, ease: 'easeInOut' } }}
          variants={{ shown: { transition: { staggerChildren: 0.22, delayChildren: 0.3 } } }}
        >
          <motion.p className="intro__kanji" lang="ja" aria-hidden="true" variants={rise}>
            囲碁
          </motion.p>
          <motion.h1 id="intro-title" className="intro__title" variants={rise}>
            Goban Dojo
          </motion.h1>
          <motion.p className="intro__lede" variants={rise}>
            Apprenez le go étape par étape, des premières libertés aux décisions de fin de partie.
            Les parties de Shūsaku et vos propres kifus restent à portée.
          </motion.p>
          <motion.div variants={rise}>
            <button
              type="button"
              className="intro__enter"
              disabled={status !== 'ready'}
              onClick={() => {
                unlockAudio();
                enter();
                useStore.getState().setSchoolOpen(true);
              }}
            >
              {status === 'ready'
                ? 'Apprendre le go'
                : status === 'error'
                  ? 'Indisponible'
                  : 'Préparation du goban…'}
            </button>
            <button
              type="button"
              className="chip intro__import"
              disabled={status !== 'ready'}
              onClick={() => {
                unlockAudio();
                enter();
              }}
            >
              Entrer au dojo
            </button>
            <button
              type="button"
              className="chip intro__import"
              disabled={status !== 'ready'}
              onClick={() => {
                unlockAudio();
                enter('parties');
              }}
            >
              Importer un SGF
            </button>
          </motion.div>
          <AccountControls />
          {status === 'ready' && (
            <motion.p className="intro__count" variants={rise}>
              {games} parties · {moves.toLocaleString('fr-FR')} coups
            </motion.p>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
