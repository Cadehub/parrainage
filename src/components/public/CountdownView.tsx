'use client';

import { useEffect, useState } from 'react';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { useLanguage } from '@/components/providers/LanguageProvider';

type TimeRemaining = {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

function getTimeRemaining(targetTime: number, now: number): TimeRemaining {
  const totalSeconds = Math.max(0, Math.floor((targetTime - now) / 1000));

  return {
    days: Math.floor(totalSeconds / 86_400),
    hours: Math.floor((totalSeconds % 86_400) / 3_600),
    minutes: Math.floor((totalSeconds % 3_600) / 60),
    seconds: totalSeconds % 60,
  };
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

export function CountdownView({
  targetTime,
  initialTime,
}: {
  targetTime: number;
  initialTime: number;
}) {
  const { locale, setLocale } = useLanguage();
  const isEnglish = locale === 'EN';
  const [remaining, setRemaining] = useState(() => getTimeRemaining(targetTime, initialTime));

  useEffect(() => {
    const updateCountdown = () => {
      const next = getTimeRemaining(targetTime, Date.now());
      setRemaining(next);

      if (targetTime <= Date.now()) {
        window.location.replace('/');
      }
    };

    updateCountdown();
    const intervalId = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(intervalId);
  }, [targetTime]);

  const units = [
    { key: 'days', label: isEnglish ? 'Days' : 'Jours', value: remaining.days },
    { key: 'hours', label: isEnglish ? 'Hours' : 'Heures', value: remaining.hours },
    { key: 'minutes', label: isEnglish ? 'Minutes' : 'Minutes', value: remaining.minutes },
    { key: 'seconds', label: isEnglish ? 'Seconds' : 'Secondes', value: remaining.seconds },
  ];

  return (
    <main className="countdown-page relative isolate flex min-h-svh items-center bg-[#24151c] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white sm:px-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_18%_18%,rgba(128,0,32,0.42),transparent_48%),radial-gradient(ellipse_at_86%_82%,rgba(212,175,55,0.12),transparent_38%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 opacity-[0.12] [background-image:linear-gradient(rgba(255,255,255,0.12)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.12)_1px,transparent_1px)] [background-size:72px_72px] [mask-image:linear-gradient(to_bottom,black,transparent_88%)]"
      />

      <div className="mx-auto flex min-h-[calc(100svh-1.5rem)] w-full max-w-5xl flex-1 flex-col justify-between gap-3 sm:min-h-[calc(100svh-2.5rem)] sm:gap-5">
        <header className="flex items-center justify-between gap-3">
          <OfficialLogos className="countdown-page__brand" size="sm" surface="framed" />
          <span className="hidden text-right font-mono text-[10px] uppercase leading-relaxed tracking-[0.16em] text-white/55 md:block">
            {isEnglish ? (
              <>
                University of Douala
                <br />
                Computer Science Department
              </>
            ) : (
              <>
                Université de Douala
                <br />
                Département Génie Informatique
              </>
            )}
          </span>
          <div
            aria-label={isEnglish ? 'Choose language' : 'Choisir la langue'}
            className="inline-flex rounded-full border border-white/15 bg-white/[0.06] p-1"
            role="group"
          >
            {(['FR', 'EN'] as const).map((language) => (
              <button
                key={language}
                aria-pressed={locale === language}
                className={`min-h-9 min-w-10 rounded-full px-2 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e2bd62] ${
                  locale === language
                    ? 'bg-[#e2bd62] text-[#24151c]'
                    : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}
                lang={language.toLowerCase()}
                onClick={() => setLocale(language)}
                type="button"
              >
                {language}
              </button>
            ))}
          </div>
        </header>

        <section className="countdown-page__content mx-auto w-full max-w-3xl py-1 text-center">
          <p className="countdown-page__eyebrow inline-flex items-center gap-2 rounded-full border border-[#d4af37]/35 bg-[#d4af37]/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-[#ead58e] sm:px-4 sm:py-2 sm:text-xs">
            <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#d4af37]" />
            {isEnglish ? 'Official launch' : 'Ouverture officielle'}
          </p>

          <h1 className="countdown-page__heading mt-3 font-serif text-[clamp(2rem,7svh,5rem)] font-medium leading-[0.98] tracking-tight text-white sm:mt-4">
            {isEnglish ? 'The countdown' : 'Le compte à rebours'}
            {' '}
            <span className="countdown-page__heading-accent mt-1 block text-[#e2bd62]">
              {isEnglish ? 'is on.' : 'est lancé.'}
            </span>
          </h1>
          <p className="countdown-page__description mx-auto mt-3 max-w-xl text-xs leading-relaxed text-white/70 sm:mt-4 sm:text-sm">
            {isEnglish
              ? 'The mentoring portal opens automatically at the time shown below.'
              : 'Le portail de parrainage ouvrira à l’heure indiquée ci-dessous.'}
          </p>

          <div
            aria-label={
              isEnglish
                ? `${remaining.days} days, ${remaining.hours} hours, ${remaining.minutes} minutes and ${remaining.seconds} seconds until launch`
                : `${remaining.days} jours, ${remaining.hours} heures, ${remaining.minutes} minutes et ${remaining.seconds} secondes avant l'ouverture`
            }
            aria-live="off"
            className="countdown-page__timer mt-5 grid grid-cols-4 gap-2 sm:mt-7 sm:gap-3"
          >
            {units.map((unit) => (
              <div
                key={unit.label}
                className="countdown-page__timer-card rounded-xl border border-white/10 bg-white/[0.06] px-1.5 py-[clamp(0.55rem,1.8svh,1rem)] shadow-[0_18px_60px_rgba(0,0,0,0.18)] backdrop-blur-sm sm:rounded-2xl sm:px-4 sm:py-[clamp(0.75rem,2.2svh,1.5rem)]"
              >
                <span className="block font-mono text-[clamp(1.35rem,5.5svh,3.25rem)] font-medium tabular-nums tracking-tight text-white">
                  {unit.key === 'days' ? unit.value : pad(unit.value)}
                </span>
                <span className="mt-1 block font-mono text-[8px] uppercase tracking-[0.1em] text-white/55 sm:text-[10px] sm:tracking-[0.15em]">
                  {unit.label}
                </span>
              </div>
            ))}
          </div>

          <p className="countdown-page__date mt-3 font-mono text-[9px] uppercase tracking-[0.12em] text-white/50 sm:mt-4 sm:text-[10px] sm:tracking-[0.16em]">
            {isEnglish ? '15 December 2026' : '15 décembre 2026'}
            <span className="px-2 text-[#d4af37]">/</span>00:00
            <span className="ml-1.5 normal-case tracking-normal">
              {isEnglish ? '(Douala time)' : '(heure de Douala)'}
            </span>
          </p>
        </section>

        <footer className="countdown-page__footer border-t border-white/10 pt-3 text-center sm:pt-4">
          <p className="text-xs text-white/45">
            IUT de Douala <span className="px-1.5 text-[#d4af37]">·</span>{' '}
            {isEnglish ? 'Computer Science Club' : 'Club Génie Informatique'}
          </p>
        </footer>
      </div>
    </main>
  );
}
