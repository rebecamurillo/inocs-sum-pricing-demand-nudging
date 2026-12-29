import { describe, expect, it } from 'vitest';
import { en } from './en';
import { fr } from './fr';

/** Every leaf string of a dictionary block. */
function leaves(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [value];
  return Object.values(value).flatMap(leaves);
}

// The strings of the mockup `mockups/p4-1-S-1-home.html`, its text and its `data-fr` (AC1). The
// title is no longer the mockup's: "set to bring more travellers" stated an unconfirmed result, so
// it now states the research's aim (lead's decision, 2026-12-28).
const MOCKUP = {
  en: {
    eyebrow: 'For cities and public transport operators',
    title:
      'Bike prices per trip: research on bringing more travellers to bike and public transport.',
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
      'Des prix de vélo par trajet : une recherche pour amener plus de voyageurs au vélo et au transport public.',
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

  it('state the title and the three points as aims, with the report page they are read on', () => {
    const unsourced = {
      en: [
        'set to bring',
        'Too often the car wins',
        'replace a car',
        'take cars off the street',
        'The figure above',
      ],
      fr: [
        'fixés pour amener',
        'Trop souvent la voiture gagne',
        'remplacer une voiture',
        'retirer des voitures',
        'Le chiffre ci-dessus',
      ],
    };
    for (const [lang, text] of [
      ['en', en],
      ['fr', fr],
    ] as const) {
      const all = leaves(text.home).join(' ');
      for (const claim of unsourced[lang]) expect(all, claim).not.toContain(claim);
      // § 1.1 "Thesis Motivation and Goals" of the report is on its printed page 3.
      expect(text.home.hero.source.page).toBe('3');
    }
    expect(en.home.hero.source.note).toBe(
      'Aims and questions of the research, not measured results.',
    );
    expect(fr.home.hero.source.note).toBe(
      'Buts et questions de la recherche, pas des résultats mesurés.',
    );
    // The citation itself is Play's: one wording for the report on every screen.
    expect(en.source.report).toBe('PhD committee report, August 2025, p. {n}');
    expect(fr.source.report).toBe('Rapport au comité de thèse, août 2025, p. {n}');
  });

  it('write the limits line with no author credit, "run" or "run unmodified", and no sentence on the hidden figure', () => {
    expect(en.home.limits.text).toBe(
      'A research model by Inria INOCS, {run} on one zone of Geneva with simulated demand.',
    );
    expect(fr.home.limits.text).toBe(
      "Un modèle de recherche d'Inria INOCS, {run} sur une zone de Genève avec une demande simulée.",
    );
    expect(en.home.limits.run).toBe('run');
    expect(en.home.limits.runUnmodified).toBe('run unmodified');
    expect(fr.home.limits.run).toBe('exécuté');
    expect(fr.home.limits.runUnmodified).toBe('exécuté sans modification');
    // The stat tile is hidden (D-4): the line points at no figure.
    for (const text of [en, fr]) {
      expect(leaves(text.home.limits).join(' ')).not.toMatch(/figure|chiffre/i);
    }
  });

  it('write the footer with the one funding sentence and the model line with no author credit', () => {
    expect(en.home.footer.statement).toBe(
      'Funded by the European Union under Horizon Europe, project SUM.',
    );
    expect(fr.home.footer.statement).toBe(
      "Financé par l'Union européenne dans le cadre d'Horizon Europe, projet SUM.",
    );
    expect(en.home.footer.source).toBe('Pricing model: Inria INOCS.');
    expect(fr.home.footer.source).toBe('Modèle de tarification : Inria INOCS.');
    expect(en.home.footer.markAlt).toBe('Funded by the European Union (placeholder)');
    expect(fr.home.footer.markAlt).toBe("Financé par l'Union européenne (provisoire)");
  });

  it('give Play the same funding sentence and mark text as Home, in EN and FR', () => {
    for (const text of [en, fr]) {
      expect(text.footer.statement).toBe(text.home.footer.statement);
      expect(text.footer.markAlt).toBe(text.home.footer.markAlt);
    }
  });

  it('hold no hover text for a missing author name, and no "co-funded" wording', () => {
    for (const text of [en, fr]) {
      const all = [...leaves(text.home), ...leaves(text.footer)].join(' ');
      expect(all).not.toMatch(/author's name|nom de l'auteur/i);
      expect(all).not.toMatch(/co-?funded|cofinancé/i);
      expect(Object.keys(text.home.limits)).not.toContain('placeholder');
      expect(Object.keys(text.home.footer)).not.toContain('placeholder');
    }
  });
});
