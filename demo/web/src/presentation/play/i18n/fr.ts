import type { PlayText } from './en';

// Every string of Play in French: the mockups' `data-fr` and UX-SPEC § Labels; the strings
// neither gives are translated here.
export const fr: PlayText = {
  top: {
    home: '← Accueil',
    title: 'Jouer · Des prix par trajet',
    steps: 'Étapes',
    language: 'Langue',
    sample: "Données d'exemple",
    largeText: 'Texte plus grand pour un grand écran',
    stepOf: 'Étape {n} sur 5 · {name}',
    done: 'Fait : {conclusion}',
  },
  step: {
    '1': {
      name: "La ville aujourd'hui",
      time: '1:00',
      rhythm: 'Lire → Essayer',
      heading: "Étape 1 · La ville aujourd'hui",
    },
    '2': {
      name: 'Vos décisions',
      time: '2:00',
      rhythm: 'Décider → Prédire',
      heading: "Vos décisions, en tant qu'opérateur",
    },
    '3': { name: 'La journée', time: '1:30', rhythm: 'Regarder', heading: 'La journée' },
    '4': {
      name: 'Comparer',
      time: '2:00',
      rhythm: 'Prédire → Comparer',
      heading: 'Comparer : votre journée face aux autres choix',
    },
    '5': {
      name: 'Ce que cela veut dire',
      time: '3:00',
      rhythm: 'Prédire → Réfléchir',
      heading: 'Ce que cela veut dire',
    },
  },
  guard: {
    '2': "Lisez d'abord la ville, ou passez à vos décisions",
    '3': "Prenez d'abord vos décisions et votre prédiction",
    '4': "Regardez d'abord la journée jusqu'au bout",
    '5': "Comparez d'abord",
  },
  entry: {
    rhythm: 'Jouer · données simulées pour {city}',
    title: "Vous gérez les vélos partagés d'une ville, avec ses transports publics.",
    stake:
      "Voyez d'abord la ville telle qu'elle est aujourd'hui ; puis décidez ; puis regardez la journée.",
    stepsIntro: 'Cinq étapes, environ 10 minutes :',
    sources:
      "Chaque nombre de Play dit d'où il vient : le modèle de tarification, une SIMULATION du démonstrateur, une valeur définie dans le Lab, le rapport au comité de thèse (août 2025), une lecture du code du modèle ou une source réelle.",
    note: "Fondé sur le rapport au comité de thèse d'août 2025 ; à revoir avec le dernier article de la recherche.",
    start: 'Commencer',
    continueAt: "Continuer à l'étape {n} · {name}",
    startAgain: 'Recommencer',
  },
  hour: {
    hourly:
      'Chaque heure est tarifée seule ; les stations commencent chaque heure comme la précédente les a laissées (simulation du démonstrateur).',
    everyStep:
      'Chaque pas de {m} minutes est tarifé seul ; les stations commencent chaque pas comme le précédent les a laissées (simulation du démonstrateur).',
  },
  city: {
    city: 'Le centre de {city}, {r} km autour de {centre}',
    decimal: ',',
  },
  pill: {
    model: 'Résultat du modèle de tarification',
    simulation: 'SIMULATION · règle {rule}, provisoire',
    simulationNoRule: 'SIMULATION',
    demonstrator: 'Calculé par le démonstrateur',
    flatPrice: 'Prix fixe défini dans le Lab : CHF {f} par trajet',
    labInput: 'Défini dans le Lab',
    realCity: 'Villes réelles · source : {source}, lu le {date}',
    realCityNoSource: 'Villes réelles',
    sample: "Données d'exemple · {label}",
    decimal: ',',
  },
  state: {
    loading: 'Chargement des résultats de Play.',
    loadFailed: "Play n'a pas pu charger ses résultats. Réessayez.",
    retry: 'Réessayer',
    missingStep: 'Aucun résultat enregistré pour {time}.',
  },
  ticket: {
    title: 'Votre billet :',
    p1: 'P-1',
    pick: 'Choix à 08:00',
    p2: 'P-2',
    none: '—',
  },
  footer: {
    statement: "Cofinancé par l'Union européenne. Projet SUM.",
    markAlt: "Cofinancé par l'Union européenne (provisoire)",
    data: "Données simulées pour {city} · aucun chiffre ici n'est mesuré",
  },
  map: {
    label: 'Carte de la ville de Play, {city}',
  },
  claim: {
    public:
      "Chaque trajet a un prix au-dessus duquel son voyageur prend le tram ou la voiture. L'opérateur décide ce que vaut un usager et jusqu'où un prix peut descendre ; le modèle fixe alors le prix de chaque trajet sous cette limite, si bien que des voyageurs d'une même heure paient des prix différents, et davantage d'entre eux ont pris un vélo avec les transports publics qu'au tarif unique de CHF 2.",
    home: "Voyez la ville aujourd'hui, prenez les décisions de l'opérateur, regardez la journée, comparez.",
  },
};
