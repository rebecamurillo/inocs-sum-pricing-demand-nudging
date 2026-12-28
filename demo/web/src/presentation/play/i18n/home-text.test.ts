import { describe, expect, it } from 'vitest';
import { en } from './en';
import { fr } from './fr';

/** Every leaf string of a dictionary block. */
function leaves(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [value];
  return Object.values(value).flatMap(leaves);
}

// The strings of the mockup `mockups/p4-1-S-1-home.html`, its text and its `data-fr` (AC1).
const MOCKUP = {
  en: {
    eyebrow: 'For cities and public transport operators',
    title: 'Bike prices per trip, set to bring more travellers to bike and public transport.',
    lead: 'A research model from the SUM project offers each trip a bike + public transport price, according to what the operator wants most. Travellers take it or leave it. Their choices decide how many take the bike with public transport.',
    tryIt: 'Try it',
    who: 'About 10 minutes · for everyone',
    cardTitle: "Play: run the city's shared bikes for a day",
    card: "See the city today, take the operator's decisions, watch the day, compare.",
    button: 'Play →',
  },
  fr: {
    eyebrow: 'Pour les villes et les opérateurs de transport public',
    title:
      'Des prix de vélo par trajet, fixés pour amener plus de voyageurs au vélo et au transport public.',
    lead: "Un modèle de recherche du projet SUM propose à chaque trajet un prix vélo + transport public, selon ce que l'opérateur veut le plus. Les voyageurs l'acceptent ou non. Leurs choix décident combien prennent le vélo avec les transports publics.",
    tryIt: 'Essayer',
    who: 'Environ 10 minutes · pour tous',
    cardTitle: 'Jouer : gérez les vélos partagés de la ville pendant une journée',
    card: "Voyez la ville aujourd'hui, prenez les décisions de l'opérateur, regardez la journée, comparez.",
    button: 'Jouer →',
  },
} as const;

describe("Home's strings (S-1)", () => {
  it.each([
    ['en', en],
    ['fr', fr],
  ] as const)('read as the mockup draws them in %s', (lang, text) => {
    const drawn = MOCKUP[lang];
    expect(text.home.hero.eyebrow).toBe(drawn.eyebrow);
    expect(text.home.hero.title).toBe(drawn.title);
    expect(text.home.hero.lead).toBe(drawn.lead);
    expect(text.home.header.tryIt).toBe(drawn.tryIt);
    expect(text.home.try.title).toBe(drawn.tryIt);
    expect(text.home.play.who).toBe(drawn.who);
    expect(text.home.play.title).toBe(drawn.cardTitle);
    expect(text.home.play.button).toBe(drawn.button);
  });

  it("take the Play card's sentence from claim.home, in EN and FR", () => {
    expect(en.claim.home).toBe(MOCKUP.en.card);
    expect(fr.claim.home).toBe(MOCKUP.fr.card);
    for (const text of [en, fr]) {
      expect(leaves(text.home)).not.toContain(text.claim.home);
    }
  });

  it('keep the three points as built, in English', () => {
    expect(en.home.hero.points.map((point) => point.title)).toEqual([
      'The problem',
      'The idea',
      'A familiar lever, a different goal',
    ]);
    expect(fr.home.hero.points).toHaveLength(3);
  });

  it('hold only non-empty strings, French where the language shows', () => {
    for (const leaf of [...leaves(en.home), ...leaves(fr.home)]) {
      expect(typeof leaf).toBe('string');
      expect(String(leaf).trim()).not.toBe('');
    }
    expect(fr.home.try.section).not.toBe(en.home.try.section);
    expect(fr.home.header.title).not.toBe(en.home.header.title);
    expect(fr.home.footer.statement).not.toBe(en.home.footer.statement);
    expect(fr.home.visual.legend).not.toBe(en.home.visual.legend);
    fr.home.hero.points.forEach((point, at) => {
      expect(point.text).not.toBe(en.home.hero.points[at]?.text);
    });
  });

  it('keep the English limits line and footer as built', () => {
    expect(en.home.limits.before).toBe('A research model by ');
    expect(en.home.limits.after).toBe(
      ", Inria INOCS, {run} on one zone of Geneva with simulated demand. The figure above comes from the model's prices and a simulation of travellers, not from a trial in the street.",
    );
    expect(en.home.footer.statement).toBe(
      'Funded by the European Union under Horizon Europe, project SUM.',
    );
    expect(en.home.footer.sourceBefore).toBe('Pricing model: ');
    expect(en.home.footer.sourceAfter).toBe(', Inria INOCS.');
  });
});
