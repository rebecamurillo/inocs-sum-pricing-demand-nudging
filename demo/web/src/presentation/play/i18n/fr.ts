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
    intro:
      "Vous gérez les vélos partagés de {city}, avec ses transports publics. Avant la réunion de votre conseil, voyez la ville telle qu'elle est aujourd'hui. Rien n'est noté ici.",
    factsTitle: '{city}, un jour de semaine',
    bikeLabel: "Le vélo aujourd'hui",
    bikeDetail: "par trajet, jusqu'à 30 min, pour tout le monde",
    tramLabel: 'Un billet de tram',
    tramDetail: 'par voyage',
    carLabel: 'La voiture',
    carValue: '≈ {c}',
    carDetail: "pour le trajet de l'exemple : essence {fuel} + parking {parking}",
    rideLabel: "Un trajet coûte à l'opérateur",
    rideDetail: "sous ce prix, un trajet perd de l'argent",
    networkLabel: 'Le réseau',
    network: '{h} pôles · {s} stations · {d} places · {b} vélos',
    networkDetail: 'vélos placés à {time}',
    demandLabel: 'Les voyageurs au fil de la journée',
    demandHourly: 'Niveau de demande par heure, 100 % = une heure ordinaire.',
    demandEveryStep: 'Niveau de demande par pas de {m} minutes, 100 % = un pas ordinaire.',
    demandChart: 'Niveau de demande de chaque pas, de {first} à {last}',
    travellers: '{n} voyageurs dans la journée.',
    collapsedFacts:
      'vélo {f} jusqu’à 30 min · tram {pt} · voiture ≈ {c} · un trajet coûte {cost} · {h} pôles, {b} vélos',
    dayTitle: "La journée aujourd'hui, au tarif unique de {f}",
    problem:
      "À {f} pour tout le monde, {x} voyageurs sur 100 prennent un vélo avec les transports publics, {y} prennent la voiture. L'opérateur gagne {till} sur la journée. À la fin de {time}, {e} des {n} stations sont vides ou pleines.",
    collapsedDay:
      '{x} sur 100 à vélo + TP, {y} en voiture · {till} · {e} des {n} stations vides ou pleines à {time}',
    barCaption: 'Sur 100 voyageurs, la journée entière',
    barLabel:
      'Sur 100 voyageurs : {x} à vélo avec les transports publics, {o} en transports publics seuls, {y} en voiture',
    modeBike: 'vélo + TP',
    modePt: 'transports publics seuls',
    modeCar: 'voiture',
    tillLabel: "Résultat de l'opérateur sur la journée (recettes − {cost} par trajet)",
    stationsLabel: 'Stations vides ou pleines à la fin de {time} (sur la carte)',
    stationsBusiestHourly:
      "Stations vides ou pleines à la fin de {time}, l'heure la plus chargée (sur la carte)",
    stationsBusiestEveryStep:
      'Stations vides ou pleines à la fin de {time}, le pas de {m} minutes le plus chargé (sur la carte)',
    stationsEvening: '{time} : {n} (simulation du démonstrateur)',
    ofN: 'sur {n}',
    travellerTitle: 'Un voyageur, à {time}',
    travellerAsk:
      "Un voyageur va de {origin} à {destination} à {time}. Jusqu'à quel prix du vélo prendrait-il encore le vélo ?",
    travellerWays: "Un voyageur va de {origin} à {destination} à {time}. Trois façons d'y aller :",
    tryTrip: "Essayer le trajet d'un voyageur ↓",
    skip: 'Passer à vos décisions →',
    takeDecisions: 'Prendre vos décisions →',
    car: 'Voiture',
    carNote: 'essence + parking',
    tramAlone: 'Tram seul',
    tramBike: 'Tram + vélo',
    plusBike: '{fare} + le prix du vélo',
    withBike: '{fare} + vélo {bike}',
    minutes: '{n} min',
    sliderQuestion: "Jusqu'à quel prix du vélo prendriez-vous encore le vélo ?",
    sliderPrompt: 'Déplacez le curseur.',
    sliderLabel: 'Prix du vélo, CHF',
    sliderToday: "aujourd'hui {f}",
    modelMark: 'le modèle : {p}',
    notScored: 'Pas noté, pas gardé sur votre billet.',
    reckoning:
      "Le modèle estime que ce voyageur prend tram + vélo jusqu'à un prix du vélo de {p} ; au-dessus, {other} lui coûte moins, minutes comptées. Au prix actuel de {f}, il prend {taken}.",
    otherPt: 'le tram seul',
    otherCar: 'la voiture',
    takesBike: 'tram + vélo',
    takesPt: 'le tram',
    takesCar: 'la voiture',
    minutesSaved:
      "Les minutes comptent comme de l'argent : tram + vélo gagne {n} minutes sur {other}.",
    minutesLost:
      "Les minutes comptent comme de l'argent : tram + vélo prend {n} minutes de plus que {other}.",
    minutesSame:
      "Les minutes comptent comme de l'argent : tram + vélo prend à peu près autant de temps que {other}.",
    takeAway:
      'Chaque trajet a un prix de bascule : au-dessus, son voyageur préfère le tram ou la voiture. Au tarif unique de {f}, tous les trajets paient la même chose.',
    mapEnd: 'Fin de {time}, tarif unique de {f}',
    mapCount: '{e} des {n} stations sont vides ou pleines.',
    legendStation: 'station : vélos sur ses places',
    legendEmpty: 'vide à la fin de {time}',
    legendFull: 'pleine à la fin de {time}',
  },
  source: {
    donkey:
      "Donkey Republic, jusqu'à 30 minutes (prix public de l'opérateur ; rapport au comité de thèse, août 2025, p. 23)",
    modelValue:
      'Valeur utilisée par le modèle (code du modèle ; rapport au comité de thèse, août 2025, p. 21)',
    carCost:
      'Calculé par le démonstrateur à partir de valeurs utilisées par le modèle (code du modèle ; rapport au comité de thèse, août 2025, p. 21)',
    labSet: 'Défini dans le Lab (non mesuré)',
    reckoning:
      'Estimation du modèle de tarification · modèle de choix de Kowald et al. (2022), estimé en Allemagne (rapport au comité de thèse, août 2025, p. 21)',
    code: 'Lu dans le code du modèle',
    report: 'Rapport au comité de thèse, août 2025, p. {n}',
    modelDefault: 'Valeur par défaut du modèle',
  },
  take: {
    title: 'À retenir',
  },
  decisions: {
    frame:
      'Vous ne fixez pas chaque prix. Vous répondez au conseil ; le modèle fixe ensuite le prix de chaque trajet, en prévoyant comment les voyageurs choisiront.',
    askedBy: 'Posée par : {role}',
    intends: 'Vise :',
    risks: 'Risque :',
    goDeeper: 'Aller plus loin',
    modelInput: 'Entrée du modèle :',
    plan: 'Votre plan',
    noEffect: 'sans effet',
    p1Ask: 'Votre prédiction, avant la journée',
    p1Question:
      "Sur 100 voyageurs aujourd'hui, combien prendront un vélo avec les transports publics avec vos décisions ? Aujourd'hui, au tarif unique de {f} : {x}.",
    p1Today: "{x} · aujourd'hui, tarif unique {f}",
    p1Label: 'Votre prédiction : voyageurs sur 100 à vélo + transports publics',
    notAnswered: 'Pas encore répondu',
    notAnsweredValue: 'pas encore répondu',
    p1More: "Votre réponse : {n} sur 100 (plus que les {x} d'aujourd'hui)",
    p1Same: "Votre réponse : {n} sur 100 (autant que les {x} d'aujourd'hui)",
    p1Fewer: "Votre réponse : {n} sur 100 (moins que les {x} d'aujourd'hui)",
    answerBoard: "Répondez d'abord au conseil",
    start: 'Lancer la journée →',
    answerFirst: "Répondez à {ids} et à la prédiction d'abord",
    listSeparator: ', ',
    missingCell: 'Aucun résultat enregistré pour ces décisions.',
    greyed:
      "Avec un prix le plus bas de {floor}, aucun trajet n'est vendu sous son coût : cette question ne change pas votre journée.",
    takeAway:
      "L'opérateur ne fixe pas chaque prix. Il décide ce que vaut un voyageur, jusqu'où un prix peut descendre, s'il récompense les vélos ramenés et combien de trajets montrer ; le modèle fixe alors le prix de chaque trajet en prévoyant comment les voyageurs choisiront.",
    mapAsked: 'Posée en D3 : stations vides ou pleines à la fin de {time}, au tarif unique de {f}',
    mapCount: '{e} sur {n}',
    legendEmpty: 'vide : aucun vélo',
    legendFull: 'pleine : aucune place libre',
    legendOther: 'autres stations',
  },
  board: {
    d1: {
      name: "La valeur d'un voyageur",
      the: "la valeur d'un voyageur",
      held: "valeur d'un voyageur {short}",
      role: 'Le service de la mobilité de la ville',
      why: 'Il demande plus de voyageurs à vélo + transport public.',
      question:
        'Si des trajets peuvent être vendus sous leur coût, combien pouvons-nous perdre pour gagner un voyageur de plus à vélo + transport public ?',
      note: "Ne s'applique que si le prix le plus bas est sous {cost}, le coût d'un trajet.",
      factCar: "Le trajet en voiture de l'exemple : {min} min, {c} (essence + parking).",
      factDrive: 'À {f}, {y} voyageurs sur 100 prennent la voiture.',
      options: {
        '0': {
          label: 'CHF 0',
          short: 'CHF 0',
          what: 'Ne jamais vendre un trajet sous son coût',
          intends: 'Chaque trajet se paie lui-même.',
          risks: 'Les trajets qui valent moins de {cost} pour leur voyageur sont perdus.',
        },
        '0p5': {
          label: 'CHF 0,50',
          short: 'CHF 0,50',
          what: "Jusqu'à {v} par voyageur",
          intends: 'Gagner quelques trajets avec une petite perte.',
          risks: "Certains trajets perdent de l'argent.",
        },
        '8': {
          label: 'CHF 8',
          short: 'CHF 8',
          what: "Jusqu'à {v} par voyageur",
          intends: 'Gagner chaque trajet que le prix le plus bas permet.',
          risks: "Des trajets perdent de l'argent partout où cela gagne un voyageur.",
        },
      },
      input: 'ridership_weight',
      unit: '(les francs que vaut un voyageur dans le score du modèle)',
      defaultValue: '8. L’unité, des francs par voyageur,',
      source: 'Lu dans le code du modèle',
    },
    d2: {
      name: 'Le prix le plus bas',
      the: 'le prix le plus bas',
      held: 'prix le plus bas {short}',
      role: 'Le responsable financier',
      why: "Chaque trajet vendu sous son coût est payé par la caisse de l'opérateur.",
      question: "Chaque trajet nous coûte {cost}. Jusqu'où le prix d'un trajet peut-il descendre ?",
      factCost: "Un trajet coûte {cost} à l'opérateur.",
      factToday: "Aujourd'hui un trajet coûte {f}, jusqu'à 30 min.",
      options: {
        '0': {
          label: 'CHF 0',
          short: 'CHF 0',
          what: 'Trajets gratuits permis',
          intends: 'Attirer des voyageurs qui ne paieraient pas.',
          risks: 'Chaque trajet gratuit coûte {cost}.',
        },
        '0p5': {
          label: 'CHF 0,50',
          short: 'CHF 0,50',
          what: 'Sous le coût',
          intends:
            'Vendre juste sous le coût pour gagner des trajets qui ne paieraient pas {cost}.',
          risks: 'Chaque trajet au prix plancher perd {loss}.',
        },
        '1': {
          label: 'CHF 1,00',
          short: 'CHF 1,00',
          what: 'Chaque trajet rapporte',
          intends: "Aucun trajet n'est vendu sous son coût.",
          risks: 'Certains voyageurs ne paieront peut-être pas autant.',
        },
      },
      input: 'P_bar',
      unit: '(CHF par trajet)',
      defaultValue: '0,60, non proposée ici.',
      source: 'Rapport au comité de thèse, août 2025, p. 24',
    },
    d3: {
      name: 'La récompense pour les vélos ramenés',
      the: 'la récompense pour les vélos ramenés',
      held: 'récompense pour les vélos ramenés : {short}',
      role: 'Le responsable des opérations',
      why: 'Une station sans vélo ou sans place libre renvoie un voyageur.',
      question:
        'Certaines stations se vident à {time}. Payons-nous les voyageurs pour ramener des vélos ?',
      factStations:
        'À {f}, {e} stations sur {n} sont vides ou pleines à la fin de {time} (sur la carte).',
      factClimb:
        'À {f}, les stations vides ou pleines passent de {a} à {t0} à {b} à {t1} (simulation du démonstrateur).',
      factBusiestHourly: "{time} est l'heure la plus chargée : demande {d} %.",
      factBusiestEveryStep: '{time} est le pas de {m} minutes le plus chargé : demande {d} %.',
      yesTag: 'taille fixée avec le chercheur (A-10)',
      options: {
        no: {
          label: 'Non',
          short: 'Non',
          what: 'Pas de bonus',
          intends: 'Des prix qui ne regardent que les voyageurs.',
          risks: 'Les stations à court de vélos le restent.',
        },
        yes: {
          label: 'Oui',
          short: 'Oui',
          what: 'Un bonus sur les trajets qui remplissent une station à court',
          intends: 'Laisser les voyageurs faire le travail des camions.',
          risks:
            'Des trajets qui prennent des vélos à des stations à court peuvent être retirés ; certains trajets de remplissage sont vendus sous leur coût.',
        },
      },
      input: 'theta',
      unit: '(Non · Oui)',
      defaultValue:
        '0,5. Bonus par trajet à vélo : θ × (remplissage de la station de départ − remplissage de la station d’arrivée),',
      source: 'Lu dans le code du modèle',
    },
    d4: {
      name: 'Les trajets montrés',
      the: 'les trajets montrés',
      held: 'trajets montrés : {short}',
      role: "Le responsable produit de l'application",
      why: "Ce que l'application montre est tout ce qu'un voyageur peut choisir.",
      question: 'Combien de trajets vélo montrons-nous à un voyageur ?',
      factTrips: "Le trajet de l'exemple, {origin} → {destination}, a {k} trajets vélo.",
      options: {
        '1': {
          label: 'Un',
          short: 'Un',
          what: 'Le modèle le choisit',
          intends: "Un écran d'application simple.",
          risks: 'Moins de façons de gagner un voyageur.',
        },
        '3': {
          label: 'Trois',
          short: 'Trois',
          what: 'Un choix court',
          intends: 'Un choix court sur un téléphone.',
          risks: "Un trajet qu'un voyageur prendrait peut être écarté.",
        },
        '10': {
          label: 'Tous',
          short: 'Tous',
          what: "Jusqu'à {n}",
          intends: 'Toutes les façons de gagner un voyageur.',
          risks: 'Une longue liste sur un téléphone.',
        },
      },
      input: 'max_displayed_alternatives',
      unit: '(trajets vélo montrés)',
      defaultValue: '10.',
      source: 'Rapport au comité de thèse, août 2025, p. 28',
    },
    d5: {
      name: 'Plus de vélos',
      the: 'les vélos en début de journée',
      held: 'vélos en début de journée : {short}',
      role: 'Le conseil',
      why: 'Une station sans vélo renvoie un voyageur ; un vélo coûte à acheter et à placer.',
      question: 'Faut-il acheter plus de vélos ?',
      factBikes: '{b} vélos et {d} places en début de journée.',
      options: {
        today: {
          label: "Comme aujourd'hui",
          short: "Comme aujourd'hui",
          what: 'Les vélos de la ville',
          intends: 'Garder les vélos que la ville a.',
          risks: 'Les stations qui se vident restent vides.',
        },
        more: {
          label: "50 % de vélos en plus en début de journée, placés comme aujourd'hui",
          short: '50 % de plus',
          what: "Plus de vélos là où ils sont aujourd'hui",
          intends: 'Plus de vélos là où les voyageurs partent.',
          risks: 'Plus de vélos à acheter et à placer.',
        },
      },
      input: 'inventory_level',
      unit: '(les vélos en début de journée)',
      defaultValue: "les vélos d'aujourd'hui.",
      source: 'Lu dans le code du modèle',
    },
  },
  scenario: {
    label: 'Scénario',
    working: 'Une journée de travail',
    integrated: 'Un billet combiné',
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
  day: {
    intro:
      'Vos décisions font tourner la ville une journée, de {from} à {to}, en {n} étapes de {m} minutes.',
    seeTitle: 'Ce que vous allez voir',
    seeMoves:
      'Les voyageurs se déplacent entre les quartiers : vert vélo + transport public, violet transport public seul, orange voiture.',
    seeGauges:
      'Chaque station est une petite jauge de vélos ; un triangle quand elle est vide, un carré quand elle est pleine.',
    seeCounters:
      'À côté de la carte, les compteurs de la journée, face à la même journée au prix fixe de {f}.',
    stops: {
      stops: "La journée s'arrête à {list}.",
      traveller: '{time} (un voyageur)',
      quietHourly: '{time} (une heure creuse)',
      quietEveryStep: '{time} (un pas de {m} minutes creux)',
      evening: '{time} (le soir)',
      listSeparator: ', ',
      lastSeparator: ' et ',
    },
    keys: 'Touchez une station ou une ligne pour la lire. Espace : lecture / pause ; ← → : étape.',
    start: '▶ Lancer la journée',
    loading: 'Chargement des résultats de la journée.',
    missingCell: 'Aucun résultat enregistré pour ces décisions.',
    soFar: 'Depuis le début de la journée',
    soFarSpan: '{from} → {to}',
    counterPtBike: 'voyageurs à vélo + transport public',
    counterPtOnly: 'en transport public seul',
    counterCar: 'en voiture',
    counterTill: "caisse de l'opérateur (recettes − coûts)",
    badgePtBike: 'V+T',
    badgePtOnly: 'T',
    badgeCar: 'Auto',
    badgeTill: 'CHF',
    atFlat: 'à {f}',
    nowTitle: 'Cette étape · {from}–{to}',
    demand: 'Demande {d} %',
    stationsNow: 'Stations vides ou pleines maintenant : {y} les vôtres · {flat} à {f}',
    legend: 'Légende',
    legendPtBike: 'vélo + transport public',
    legendPtOnly: 'transport public seul',
    legendCar: 'voiture',
    legendStation: 'station : vélos / bornes',
    legendEmpty: 'vide',
    legendFull: 'pleine',
    legendText:
      'Chaque marque représente 10 voyageurs. Leur mouvement dans une étape est tiré des totaux de cette étape : ni voyageurs suivis, ni minutes mesurées.',
    legendPill: 'SIMULATION · simulation du démonstrateur',
    mapYours: 'Carte de {city} : voyageurs entre les quartiers, stations en jauges',
    mapFlat: 'Carte de {city} au prix fixe de {f}',
    view: 'La carte montre',
    viewYours: 'Vos décisions',
    viewFlat: 'Prix fixe {f}',
    sideBySide: 'Côte à côte',
    play: 'Lecture',
    pause: 'Pause',
    speed: 'Vitesse',
    previous: 'Étape précédente',
    next: 'Étape suivante',
    timeline: 'Heure de la journée',
    drawer: 'Graphiques de la journée',
    chartRiders: 'Vélo + transport public, sur 100 voyageurs, à chaque étape',
    chartStations: 'Stations vides ou pleines à la fin de chaque étape',
    chartKey: 'les vôtres, encre · prix fixe {f}, gris · chaque étape seule, jamais additionnée',
    station: '{id} : {b} vélos, {c} bornes',
    stationEmpty: 'vide',
    stationFull: 'pleine',
    stationHistory: 'Vélos à la fin de chaque étape jusqu’ici ; 0 vide, {c} pleine.',
    line: '{origin} → {destination}',
    lineTitle: '{origin} → {destination} · étape de {time}',
    travellers: 'Voyageurs',
    yours: 'les vôtres',
    flat: 'prix fixe {f}',
    modePtBike: 'vélo + TP',
    modePtOnly: 'TP seul',
    modeCar: 'voiture',
    offers: 'Trajets à vélo proposés',
    noOffer: 'Aucun trajet à vélo proposé à cette étape.',
    bikePrice: 'prix du vélo {p}',
    close: 'Fermer',
    stop: {
      head: '{time} · {what}',
      travellerHead: 'Arrêt : un voyageur',
      quietHead: {
        hourly: 'Arrêt : une heure creuse',
        everyStep: 'Arrêt : un pas de {m} minutes creux',
      },
      eveningHead: 'Arrêt : le soir',
      travellerTitle: 'Un voyageur va de {origin} à {destination}',
      menuIntro:
        'Le menu écrit par vos décisions : les trajets à vélo qui ont transporté des voyageurs de cette paire, chaque prix du vélo face au prix fixe de {f}.',
      question: 'Quel trajet prenez-vous ?',
      legs: { BICYCLE: 'Vélo', BUS: 'Bus', TRAM: 'Tram', RAIL: 'Train' },
      tripMinutes: '{n} min · vélo + billet {fare}',
      minutes: '{n} min',
      bike: 'vélo',
      flatDiff: 'fixe : {f} · {diff}',
      difference: '{x}, {word}',
      less: 'moins',
      more: 'plus',
      same: 'pareil',
      beats: "Jusqu'à {p}, ce trajet bat encore {other}.",
      other: { pt_only: 'le tram', car: 'la voiture' },
      ptAlone: 'Transport public seul',
      ptAloneNote: 'billet, non touché par les prix du vélo',
      car: 'La voiture',
      carNote: 'carburant + stationnement',
      take: 'Prendre ce trajet',
      pickFirst: "Choisissez d'abord un trajet",
      noOffer: "Aucun trajet à vélo n'a transporté de voyageur de cette paire à {time}.",
      consequence:
        'Vous payez {total} en tout (vélo {q} + billet {fare} ; {diff}, face au prix fixe) et mettez {t} min.',
      consequenceBike: 'Le vélo coûte {q} ; le trajet prend {t} min.',
      consequencePt: 'Transport public seul : {pt}, {t2} min.',
      consequenceCar: 'La voiture : {c}, {t3} min.',
      simulated:
        "Votre trajet n'est pas dans la simulation ; les {n} voyageurs simulés de cette paire y sont.",
      think: 'À méditer',
      r1Default:
        "Ce trajet fait gagner {t} minutes à son voyageur sur {other} ; le modèle estime qu'il vaut jusqu'à {p} pour le vélo, et l'a tarifé {q}.",
      r1DefaultNoWorth:
        "Ce trajet fait gagner {t} minutes à son voyageur sur {other} ; le modèle l'a tarifé {q}.",
      r1Price: 'Le modèle a tarifé ce trajet {q}.',
      r1FlatLoss:
        'Au prix fixe de {f}, ce voyageur prend {other} : le vélo lui fait gagner {t} minutes, qui valent environ {p} pour lui.',
      r1FlatLossNoWorth:
        'Au prix fixe de {f}, ce voyageur prend {other} : le vélo lui fait gagner {t} minutes.',
      r1Won: "Le modèle l'a tarifé {q} et a gagné le trajet.",
      r1Range: {
        hourly:
          "À cette heure, les prix proposés vont de {lo} à {hi} : chacun suit ce que son trajet fait gagner, pas l'affluence de l'heure.",
        everyStep:
          "À ce pas de {m} minutes, les prix proposés vont de {lo} à {hi} : chacun suit ce que son trajet fait gagner, pas l'affluence du pas.",
      },
      r1Skipped:
        "Aucun trajet choisi à {time} : aucun trajet à vélo n'a transporté de voyageur de cette paire.",
      sameTrip: 'Le même trajet aux autres étapes :',
      sameTripAt: '{time} {q}',
      noMove: 'Le modèle tarife les trajets de chaque étape ; il ne déplace pas les départs.',
      quietTitle: {
        hourly: '{time}, une heure creuse',
        everyStep: '{time}, un pas de {m} minutes creux',
      },
      quietDemand: "Demande {d} % de l'habituel, contre {d0} % à {time}.",
      quietTrip: 'Votre trajet de {time}, à {now}',
      quietPrice: '{trip} · vélo {q} (fixe : {f}) · à {time} : {then}',
      r3Same: {
        hourly: 'Moins de voyageurs à cette heure, et ce trajet coûte {q}, comme à {time}.',
        everyStep:
          'Moins de voyageurs à ce pas de {m} minutes, et ce trajet coûte {q}, comme à {time}.',
      },
      r3SameAs: 'Ce trajet coûte {q}, comme à {time}.',
      r3SameWhy: "Ce que le trajet fait gagner n'a pas changé, son prix non plus.",
      r3Different: 'Ce trajet coûte {now} maintenant, {then} à {time}.',
      r3Short:
        'À {time}, {k} stations manquaient de vélos, et le modèle a tarifé les vélos disponibles pour les voyageurs prêts à payer le plus.',
      r3ShortOnly: 'À {time}, {k} stations manquaient de vélos.',
      eveningTitle: '{time}, le soir',
      eveningDemand: "Demande {d} % de l'habituel.",
      r4: 'À {time}, les stations gardent ce que la journée leur a laissé : {k} ont commencé cette étape à court de vélos ({k0} le jour au prix fixe).',
      r4NoFlat:
        'À {time}, les stations gardent ce que la journée leur a laissé : {k} ont commencé cette étape à court de vélos.',
      r4Reward:
        'Les trajets qui ont amené un vélo vers une station plus vide ont touché la récompense toute la journée.',
      ringed: 'Les {n} stations sont entourées sur la carte.',
      continue: 'Continuer la journée ▶',
    },
    end: {
      head: 'Fin de la journée',
      riders:
        "Sur 100 voyageurs aujourd'hui, {a} ont pris un vélo avec les transports publics ({b} à {f}).",
      ridersBoth:
        'Sur les {n} nouveaux, {c} ont laissé une voiture et {p} les transports publics seuls.',
      ridersCar: 'Sur les {n} nouveaux, {c} ont laissé une voiture.',
      ridersPt: 'Sur les {n} nouveaux, {p} ont laissé les transports publics seuls.',
      ridersNew: '{n} nouveaux voyageurs.',
      moreCar: "{k} voyageurs de plus qu'à {f} ont pris la voiture.",
      morePt: "{k} voyageurs de plus qu'à {f} ont pris les transports publics seuls.",
      same: "Vos décisions ont amené autant de voyageurs qu'à {f} aujourd'hui.",
      fewer: "Vos décisions n'ont pas amené plus de voyageurs aujourd'hui.",
      till: "L'opérateur a obtenu {r} ({r0} à {f}).",
      stations:
        'Les stations vides ou pleines sont restées entre {lo} et {hi} toute la journée ({lo0} à {hi0} à {f}).',
      stationsYours:
        'Les stations vides ou pleines sont restées entre {lo} et {hi} toute la journée.',
      footnote:
        "Les nouveaux voyageurs sont comptés paire par paire, en différence avec la journée au prix fixe (net). Le rapport au comité de thèse (août 2025, p. 23) n'affirme pas moins de trajets en voiture qu'à {f} ; ce décompte est propre à Jouer.",
      ownResult: 'Résultat propre à Jouer, absent du rapport',
      answer:
        'Vous avez dit {answer}. Sur la journée, la simulation donne {m} avec vos décisions et {f1} avec le prix fixe.',
      close: 'Proche de ce que donne la simulation.',
      other: 'La simulation donne autre chose.',
      noAnswer: "Vous n'avez pas répondu à P-1.",
      takeMore:
        "Avec un prix par trajet, plus de voyageurs prennent vélo + transports publics qu'au tarif unique de {f}.",
      takeNotMore:
        'Certains jours, un prix par trajet change peu. Les résultats de la recherche portent sur tout le réseau étudié, pas sur chaque réglage.',
      takeNote:
        'La recherche a comparé ses prix à un tarif unique de {f} avec son propre modèle de choix ; Jouer utilise la règle simplifiée du démonstrateur des deux côtés. Les chiffres de Genève de la recherche portent sur une matinée, sur une demande générée.',
      reportPages: '22-23',
      compare: 'Comparer →',
    },
  },
  compare: {
    sub: 'Les mêmes voyageurs, la même ville, une journée entière. Chaque ligne est une journée.',
    toDecisions: 'Vos décisions →',
    p2Ask: 'Votre prédiction, avant la comparaison',
    p2Question:
      'Laquelle de vos décisions a le plus changé le nombre de voyageurs à vélo avec les transports publics ?',
    p2None: "Aucune ne l'a beaucoup changé",
    p2See: 'Voir ce que donne la simulation',
    p2Pick: "Choisissez d'abord une réponse",
    p2Answer:
      'Vous avez dit {d}. Dans Play aujourd’hui, {dStar} a le plus changé le nombre de voyageurs : de {x1} à {x2} sur 100.',
    p2NoneSaid: "qu'aucune ne l'a beaucoup changé",
    p2NoResult: 'Aucun résultat enregistré pour cette journée.',
    close: 'Proche de ce que donne la simulation.',
    other: 'La simulation donne autre chose.',
    spread: 'Combien chaque décision a changé les voyageurs, sur 100, les autres tenues : {list}.',
    spreadItem: '{name} {min}–{max}',
    separator: ' · ',
    answerSeparator: ' ; ',
    compareBy: 'Comparer selon :',
    held: 'Autres décisions tenues aux vôtres : {list}. Les lignes ne diffèrent que par {lever}.',
    heldNone: 'Les lignes ne diffèrent que par {lever}.',
    rowFlat: "Aujourd'hui, prix fixe {f}",
    rowFlatSub: '{f} pour chaque trajet',
    rowYours: 'Votre journée',
    rowOption: '{label} · {what}',
    rowSay: '{name} : {label}',
    gap: 'Aucun résultat enregistré pour cette journée.',
    added: "{n} vélos de plus ; {m} n'auraient pas tenu dans leur station.",
    addedFit: '{n} vélos de plus.',
    who: {
      title: 'Qui prend quoi ?',
      caption: "sur 100 voyageurs de la journée, selon ce qu'ils prennent",
      label: '{row} : {x} vélo + TP, {o} TP seuls, {y} voiture, sur 100',
      answer: '{row} : {n} sur 100 à vélo + transports publics',
      today: "Aujourd'hui : {n}.",
    },
    price: {
      title: 'Combien un voyageur paie-t-il le vélo ?',
      caption: "prix moyen du vélo par trajet, face aux {f} d'aujourd'hui",
      answer: '{row} : {price} le trajet à vélo',
      foot: "Ligne pointillée : aujourd'hui, {f} le trajet jusqu'à 30 min",
    },
    earn: {
      title: "Combien l'opérateur gagne-t-il sur la journée ?",
      caption: 'recettes − {cost} par trajet, {first}–{last}',
      answer: '{row} rapporte {till}',
      today: "Aujourd'hui : {till}.",
      foot: "Calculé à partir des prix du modèle et des voyageurs simulés ; un trajet coûte {cost} à l'opérateur",
    },
    stations: {
      title: 'Les stations se vident-elles ou débordent-elles au fil de la journée ?',
      caption:
        'stations vides ou pleines à la fin de chaque {step}, {first}–{last}, sur {s} · même échelle sur chaque ligne · jamais additionnées',
      stepHourly: 'heure',
      stepEvery: 'pas de {m} minutes',
      most: 'au plus : {n} à {time}',
      answer: '{row} reste entre {lo} et {hi}',
      today: 'À {f}, jusqu’à {hi}.',
    },
    cause: {
      d1: {
        who: 'À {lowest} le modèle ne vend aucun trajet sous son coût ; au-dessus, il en vend certains à perte pour gagner le trajet.',
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: "Le score du modèle vaut valeur d'un voyageur × voyageurs + recettes − {cost} par étape à vélo (+ la récompense) : ce qu'il ajoute en voyageurs, il peut le payer en recettes.",
        stations:
          'Les stations ne comptent dans le score du modèle que par la récompense pour les vélos ramenés ; sinon leur nombre suit les voyageurs ajoutés.',
      },
      d2: {
        who: 'Un trajet ne peut être gagné que si son prix de bascule atteint le prix le plus bas permis : chaque marche du plancher perd tous les trajets dont le prix de bascule est en dessous.',
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: 'À {lowest} le modèle gagne des trajets à des prix proches de zéro, chacun coûtant {cost} ; à {highest} les trajets qui paieraient moins sont perdus.',
        stations:
          'Les stations ne comptent dans le score du modèle que par la récompense pour les vélos ramenés ; sinon leur nombre suit les voyageurs ajoutés.',
      },
      d3: {
        who: "La récompense change les trajets proposés, pas le prix d'un trajet gagné.",
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: 'Le bonus compte dans le score du modèle, pas dans la caisse : le modèle renonce à des recettes pour déplacer des vélos.',
        stations:
          'La récompense change les trajets que propose le modèle : un trajet qui remplit une station vide peut être vendu sous son coût pour le gagner ; un trajet qui en vide une peut être abandonné.',
      },
      d4: {
        who: 'Le modèle choisit les trajets à montrer ; un voyageur ne choisit que parmi les trajets montrés.',
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: "Le score du modèle vaut valeur d'un voyageur × voyageurs + recettes − {cost} par étape à vélo (+ la récompense) : ce qu'il ajoute en voyageurs, il peut le payer en recettes.",
        stations:
          'Les stations ne comptent dans le score du modèle que par la récompense pour les vélos ramenés ; sinon leur nombre suit les voyageurs ajoutés.',
      },
      d5: {
        who: 'Seuls les vélos du début de journée diffèrent ; les vélos ajoutés sont placés comme aujourd’hui.',
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: "Le score du modèle vaut valeur d'un voyageur × voyageurs + recettes − {cost} par étape à vélo (+ la récompense) : ce qu'il ajoute en voyageurs, il peut le payer en recettes.",
        stations:
          'Plus de vélos au départ remplissent les stations qui se videraient, là où elles sont aujourd’hui.',
      },
      city: {
        who: 'La voiture coûte plus, donc plus de trajets valent la peine à vélo + transports publics.',
        price:
          'Le modèle fixe chaque trajet gagné au prix de bascule de son voyageur, jamais sous le prix le plus bas.',
        earn: "Le score du modèle vaut valeur d'un voyageur × voyageurs + recettes − {cost} par étape à vélo (+ la récompense) : ce qu'il ajoute en voyageurs, il peut le payer en recettes.",
        stations:
          'Les stations ne comptent dans le score du modèle que par la récompense pour les vélos ramenés ; sinon leur nombre suit les voyageurs ajoutés.',
      },
    },
    r2: {
      d1: {
        default:
          'À {lowest} le modèle ne vend aucun trajet sous son coût ; au-dessus, il en vend certains à perte pour gagner le trajet.',
        same: 'Mêmes voyageurs, même prix le plus bas. Seul ce que vous accepteriez de perdre par voyageur diffère. À {floor} un trajet peut perdre au plus {loss}, donc {a} et {b} donnent la même journée.',
        sameNoLoss:
          'Mêmes voyageurs, même prix le plus bas. Seul ce que vous accepteriez de perdre par voyageur diffère. À {floor}, {a} et {b} donnent la même journée.',
      },
      d2: {
        default:
          "Mêmes voyageurs, même valeur d'un voyageur. Seul le prix le plus bas diffère. Les trajets gratuits remplissent plus de vélos, mais chacun coûte {cost} à l'opérateur ; à {highest} les trajets qui paieraient moins sont perdus. Regardez ce que chacun rapporte.",
        research:
          "Dans la recherche, le plus grand profit est venu d'un prix le plus bas sous le coût d'un trajet.",
        play: 'Ici, le plus grand profit est venu à {option}.',
      },
      d3: {
        default:
          "Seule la récompense d'équilibre diffère. Les trajets qui mènent un vélo d'une station plus pleine à une plus vide gagnent un bonus. Elle change les trajets proposés, pas le prix d'un trajet gagné.",
      },
      d4: {
        default:
          'Seul le nombre de trajets montrés diffère. Le modèle choisit les trajets à montrer.',
        pair: '{origin} → {destination} à {time}',
        line: '{row} : {trips}',
        trip: '{trip}, {status}',
        carried: 'proposé à {q} (fixe : {f})',
        nobody: 'Proposé à {q}, personne ne le prend',
        notOffered: 'Non proposé',
      },
      d5: {
        default:
          'Seuls les vélos du début de journée diffèrent ; les vélos ajoutés sont placés comme aujourd’hui.',
      },
    },
    takeAway:
      'Aucune décision ne gagne sur tout : ce qui amène des voyageurs coûte du profit, et inversement.',
    takePlay: 'Ici, {d} a le plus changé le nombre de voyageurs.',
    reportPage: '28',
    city: {
      title: 'Et si la ville…',
      sub: "L'opérateur fixe les prix ; la ville fixe le stationnement et les billets.",
      open: 'Ouvrir ses graphiques →',
      close: 'Fermer ses graphiques',
      held: 'Montré sur le réglage de référence, pas sur le vôtre. Les deux lignes ne diffèrent que par {card}.',
      answer:
        '{card} : {n} sur 100 à vélo + transports publics, contre {n0} sur le réglage de référence.',
      integratedTitle: 'Un billet combiné',
      integratedSub: 'Un seul billet pour le vélo et les transports publics (scénario 2).',
    },
    deeper: {
      summary: 'Aller plus loin : voyageurs face au profit, et tous les chiffres',
      picture: "Voyageurs face au résultat de l'opérateur, un point par journée",
      pictureSub: 'Chaque journée des lignes ci-dessus, vos décisions tenues sauf une.',
      axisRiders: 'vélo + TP, sur 100',
      axisResult: "résultat de l'opérateur",
      apart:
        "Aucune journée n'a à la fois le plus de voyageurs et le plus de profit : {a} a le plus de voyageurs ({r} sur 100), {b} le plus de profit ({p}).",
      both: '{a} a à la fois le plus de voyageurs et le plus de profit.',
      table: 'Tous les chiffres (vue avancée)',
      day: 'Journée',
      differs: 'Ce qui diffère de la vôtre',
      ptBike: 'Vélo + TP',
      ptOnly: 'TP seuls',
      car: 'Voiture',
      price: 'Prix moyen du vélo',
      result: "Résultat de l'opérateur",
      stations: 'Stations vides ou pleines, le pas le plus haut',
      yours: 'la vôtre',
      flat: 'un prix fixe de {f} pour chaque trajet',
      only: '{name} seulement',
      reference: 'le réglage de référence',
    },
    map: {
      caption: 'Stations à la fin de',
      time: 'Heure sur la carte',
      rows: 'Journée sur la carte',
      empty: 'vide',
      full: 'pleine',
      usable: 'utilisable',
    },
    next: 'Suivant : ce que cela veut dire →',
    answerFirst: "Répondez d'abord",
  },
  extra: {
    model_default: {
      title: 'Le réglage par défaut du modèle',
      row: 'Réglage par défaut du modèle',
      sub: 'le réglage propre au modèle',
      shownOn: 'Montré sur le réglage par défaut du modèle, pas sur le vôtre.',
    },
    city_parking_5: {
      title: 'Relever le stationnement à {fee}',
      row: 'Réglage par défaut + stationnement {fee}',
      sub: 'le stationnement de la voiture seulement',
      differs: 'le stationnement de la voiture',
    },
  },
  ticket: {
    title: 'Votre billet :',
    flat: "Aujourd'hui, tarif unique de {f} :",
    flatBike: '{x} sur 100 à vélo + TP',
    flatDrive: '{y} en voiture',
    flatStations: '{e} stations à {time}',
    next: 'Vos décisions : à venir',
    p1: 'P-1',
    p1Value: "{n} (aujourd'hui : {x})",
    pick: 'Choix à {time}',
    p2: 'P-2',
    none: '—',
    noEffect: 'sans effet',
    button: 'Votre billet ▾',
    pickTrip: '{trip} · {q}, en tout {total} (fixe : {flatTotal})',
    pickSkipped: "aucun trajet à vélo n'a transporté de voyageur",
    p1Simulation: ' · simulation {m} ; fixe {f1}',
    p2Value: '{d} · Jouer : {dStar}',
  },
  footer: {
    statement: "Cofinancé par l'Union européenne. Projet SUM.",
    markAlt: "Cofinancé par l'Union européenne (provisoire)",
    data: "Données simulées pour {city} · aucun chiffre ici n'est mesuré",
  },
  map: {
    label: 'Carte de la ville de Play, {city}',
  },
  debrief: {
    p3Ask: 'Votre prédiction, avant qui paie',
    p3Question:
      "Sur la journée, {first}–{last}, avec vos décisions, qui paie le vélo plus cher qu'au tarif unique de {f} ?",
    p3: {
      nobody: 'Personne : tout le monde paie moins',
      some: "Les voyageurs de certains lieux paient plus, d'autres moins",
      everyone: 'Tout le monde paie plus',
    },
    p3Said: {
      nobody: 'personne ne paie plus',
      some: "certains lieux paient plus, d'autres moins",
      everyone: 'tout le monde paie plus',
    },
    p3See: 'Voir ce que donne la simulation',
    p3Pick: "Choisissez d'abord une réponse",
    after:
      'Après votre réponse : qui paie plus, qui paie moins ; ce que la recherche a trouvé ; les villes réelles ; les limites ; votre billet.',
    who: {
      title: 'Qui paie plus, qui paie moins',
      answer:
        "Vous avez dit {answer}. La simulation donne {result} : sur la journée, {more} des {riders} voyageurs à vélo + transports publics partant de ces {k} lieux paient le vélo plus cher qu'à {f}, {less} moins cher.",
      close: 'Proche de ce que donne la simulation.',
      other: 'La simulation donne autre chose.',
      noResult: 'Aucun résultat enregistré de qui paie plus ou moins pour cette journée.',
      from: 'Départ',
      more: "Plus qu'à {f}",
      less: "Moins qu'à {f}",
      rowMore: '{n} paient plus',
      rowLess: '{n} paient moins',
      sum: 'Ces {k} lieux',
      signsBoth:
        "Depuis {more}, les voyageurs paient en moyenne plus qu'à {f} ; depuis {less}, ils paient en moyenne moins.",
      signsMore: "Depuis {more}, les voyageurs paient en moyenne plus qu'à {f}.",
      signsLess: "Depuis {less}, les voyageurs paient en moyenne moins qu'à {f}.",
      listSeparator: ', ',
      lastSeparator: ' et ',
      why: {
        hourly:
          "Ceux qui paient plus font les trajets qui font gagner le plus de minutes face au tram ou à la voiture : chaque prix suit ce que son trajet fait gagner à son voyageur, pas l'affluence de l'heure.",
        everyStep:
          "Ceux qui paient plus font les trajets qui font gagner le plus de minutes face au tram ou à la voiture : chaque prix suit ce que son trajet fait gagner à son voyageur, pas l'affluence du pas.",
      },
      context:
        '{first}–{last} · vos décisions ({decisions}) · voyageurs à vélo + transports publics seulement · les {k} lieux de départ avec le plus de cyclistes · les mêmes trajets à {f} par course.',
      contextSeparator: ', ',
      absent:
        'Qui paie plus et qui paie moins ne se distinguent pas par lieu de départ ce jour-là ; cette partie est donc laissée de côté.',
    },
    whyTitle: 'Pourquoi, lu dans le code',
    research: {
      title: 'Ce que la recherche a trouvé',
      sub: "Chaque phrase de la recherche avec sa page ; dessous, s'il existe, le pourquoi lu dans le code du modèle, tenu à part tant que l'auteur du modèle ne l'a pas confirmé.",
      seen: 'Vu dans Jouer',
      notShown: 'Dans le rapport, non montré dans Jouer',
      open: 'Encore ouvert',
      own: 'Propre à Jouer, absent du rapport',
    },
    pages: {
      c1: '22–23',
      c6: '28',
      c3: '25',
      c4: '24',
      menu: '28',
      c2: '23–24',
      c7: '21, 22, 28',
      c5: '24–25',
      c8: '29',
    },
    claim: {
      c1: 'Face à un tarif unique de CHF 2 par course sur les mêmes voyageurs, des prix fixés trajet par trajet mettent plus de voyageurs sur vélo + transports publics.',
      c6: "Le même modèle sert des buts différents en changeant ce qu'il compte le plus ; le profit et les usagers tirent en sens contraire.",
      c3: "Les courses gratuites amènent le plus d'usagers ; un prix le plus bas plus élevé en amène moins.",
      c4: "Dans la recherche, le plus de profit est venu avec un prix le plus bas de CHF 0.50, sous le coût d'une course.",
      c4Play: 'Jouer trouve la même chose.',
      c4Here: 'Ici, le plus de profit est venu avec {option}.',
      menu: 'Le modèle choisit aussi quels trajets proposer, et cela oriente les voyageurs.',
      c2: 'Des prix fixés sans prévoir le choix des voyageurs montent en haut de la fourchette de prix ; proposés à des voyageurs qui choisissent, ils en laissent très peu sur vélo + transports publics.',
      c7: "Les résultats dépendent fortement de la façon dont on suppose que les voyageurs choisissent : la recherche a utilisé un modèle de choix estimé en Allemagne et en demande un local ; les plus grands réseaux testés n'ont pas été résolus en deux heures.",
      c5: 'Plus de vélos au départ changent peu de chose.',
      c8: "Jusqu'où les prix peuvent remplacer les camions qui déplacent les vélos, sans que les stations se vident.",
      c8Play:
        'La journée de Jouer porte les vélos {across} selon sa propre règle ; elle ne répond pas à cette question.',
    },
    why: {
      c1: "Le modèle fixe le prix de chaque trajet juste sous le prix auquel son voyageur prendrait plutôt le tram ou la voiture. Un tarif unique de {f} perd tout trajet dont le prix de bascule est sous {f} ; le modèle peut gagner ces trajets avec un prix plus bas, jusqu'au plancher.",
      c6: "Le score du modèle est : valeur d'un usager × usagers + recettes − {cost} par trajet à vélo + un bonus d'équilibre de θ × (remplissage de la station de départ − remplissage de la station d'arrivée) par trajet à vélo. La valeur d'un usager est en francs : elle dit combien de profit l'opérateur cède pour un usager de plus. Elle change les trajets gagnés et montrés, pas le prix d'un trajet gagné : un trajet gagné garde son prix de bascule.",
      c3: 'Un trajet ne peut être gagné que si son prix de bascule est égal ou supérieur au prix le plus bas permis : chaque marche du plancher perd tout trajet dont le prix de bascule est en dessous.',
      c4: "Chaque usager ajoute sa valeur au score du modèle. Avec un plancher de CHF 0.50, les trajets qui paient 0.50–{costNumber} sont vendus à une petite perte que la valeur de l'usager rembourse ; à CHF 1.00, les trajets qui paieraient {costNumber}–1.00 sont perdus ; à CHF 0, le modèle gagne des trajets à des prix proches de zéro, chacun coûtant {cost} par course.",
      c2: 'Dans le modèle, seule la réponse des voyageurs garde un prix sous le haut de sa fourchette ; retirez cette réponse et un prix qui cherche la recette monte en haut, au-dessus de la plupart des prix de bascule.',
    },
    across: { hourly: "d'heure en heure", everyStep: "d'un pas de {m} minutes à l'autre" },
    stepWord: { hourly: 'heure', everyStep: 'pas de {m} minutes' },
    own: {
      newRiders:
        "Nouveaux usagers : {n} voyageurs ; {car} d'entre eux ont quitté la voiture, {pt} les seuls transports publics (comptés paire par paire face à la journée au tarif unique, en net).",
      newRidersCar:
        "Nouveaux usagers : {n} voyageurs ; {car} d'entre eux ont quitté la voiture (comptés paire par paire face à la journée au tarif unique, en net).",
      newRidersPt:
        "Nouveaux usagers : {n} voyageurs ; {pt} d'entre eux ont quitté les seuls transports publics (comptés paire par paire face à la journée au tarif unique, en net).",
      newRidersOnly:
        'Nouveaux usagers : {n} voyageurs (comptés paire par paire face à la journée au tarif unique, en net).',
      noNewRiders: 'Aucun nouvel usager face à la journée au tarif unique.',
      stations:
        "Les stations vides ou pleines à la fin de chaque {step} sont restées entre {lo} et {hi} sur {s} toute la journée ({lo0} à {hi0} au tarif unique de {f}) ; jamais additionnées. La recherche n'en compte aucune : dans les flux de son modèle, aucune station ne passe sous vide ni au-dessus de plein.",
      stationsYours:
        "Les stations vides ou pleines à la fin de chaque {step} sont restées entre {lo} et {hi} sur {s} toute la journée ; jamais additionnées. La recherche n'en compte aucune : dans les flux de son modèle, aucune station ne passe sous vide ni au-dessus de plein.",
      totals: 'Sur la journée, sur 100 voyageurs : {m} à vélo + transports publics ({f1} à {f}).',
      period: '{n} pas de {minutes} minutes, chacun tarifé seul, additionnés.',
    },
    t3: 'La recherche a comparé ses prix au tarif unique de CHF 2 avec son propre modèle du choix des voyageurs ; Jouer utilise la règle simplifiée du démonstrateur des deux côtés. Les chiffres de Genève de la recherche portent sur une période, {from}–{to}, sur une demande générée.',
    r4: "Fondé sur le rapport au comité de thèse d'août 2025. À revoir avec le dernier article de la recherche.",
    hal: "Notre résumé du résumé HAL, pas une citation : un travail ultérieur de la recherche propose, à chaque station de départ, un menu de destinations, de départs différés et de prix, qu'un voyageur peut prendre ou refuser. Jouer ne montre pas ce modèle.",
    halLink: 'Résumé HAL hal-05882920',
    real: {
      title: 'Ce que font les villes réelles',
      text: "Plusieurs systèmes de vélos en libre-service récompensent les usagers qui prennent un vélo dans une station pleine ou en ramènent un dans une station vide : des points ou des minutes gratuites en plus d'un prix fixe (Citi Bike Bike Angels à New York, BIXI à Montréal, Indego à Philadelphie, Vélib' à Paris). Nous n'avons trouvé aucune ville qui fixe un prix pour chaque trajet en optimisant selon le choix des voyageurs.",
      source: 'pages des opérateurs',
      date: '2026-12-14',
    },
    limits: {
      three: 'Trois limites',
      some: 'Limites',
      aTitle: 'Les récompenses peuvent être détournées.',
      aText:
        "À New York, des usagers ont fait des allers-retours de vélos entre stations voisines pour cumuler des points, jusqu'à ce que l'opérateur y mette fin en 2024.",
      aSource: 'TechCrunch, 19 sept. 2024',
      aDate: '2026-12-14',
      bTitle: 'Tout le monde ne paie pas moins.',
      bText:
        "Depuis certains lieux, certains voyageurs paient le vélo plus cher qu'à {f} : voir qui paie plus, plus haut.",
    },
    ticket: {
      title: 'Votre billet, à côté de ce que la journée a donné',
      you: 'Vous',
      day: 'La journée',
      decision: '{id} {name}',
      option: '{option} : {r} sur 100, {till}',
      optionSame: '{option} : la même journée que la vôtre ({r} sur 100)',
      optionMissing: '{option} : aucun résultat enregistré',
      yours: '(la vôtre : {r}, {till})',
      separator: ' · ',
      pick: 'Choix de {time}',
      pickYou:
        '{trip} : vélo {q} (tarif unique : {f}) ; en tout {total} (tarif unique : {flatTotal})',
      pickDay:
        '{n} voyageurs simulés de cette paire ; transports publics seuls {pt}, {t2} min ; voiture {c}, {t3} min',
      p1: 'P-1 usagers sur 100',
      p1Day: '{m} ({f1} au tarif unique de {f})',
      p2: 'P-2 a le plus changé les usagers',
      p2Day: '{dStar} : de {x1} à {x2} sur 100',
      p3: 'P-3 qui paie plus',
      p3Day: '{tone} : {more} plus, {less} moins, depuis {k} lieux',
      p3Same: 'la même chose',
      p3Other: 'autre chose',
      p3NotAsked: 'non posée : pas séparable par lieu ce jour-là',
      noResult: 'aucun résultat enregistré',
      prices: 'Prix :',
      totals: 'Totaux :',
      carCost: 'Coût de la voiture :',
      riders: 'Usagers, stations, résultats :',
    },
    poll: {
      question: 'Si vous gériez les vélos, combien vaudrait pour vous un voyageur de plus ?',
      answer:
        "Il n'y a pas de bonne réponse. Le modèle pèse les usagers contre le profit à la valeur que vous lui donnez ; le prix de chaque trajet en découle.",
    },
    takeAway:
      "Ici, des prix fixés trajet par trajet par un modèle qui prévoit le choix des voyageurs ont mis plus de voyageurs sur vélo + transports publics qu'un tarif unique de CHF 2, et chaque décision avait un coût.",
    takePages: '22–23, 28',
    playAgain: 'Rejouer',
    home: 'Accueil',
    integrated: 'Rejouer avec un billet combiné',
    deeper: {
      summary: 'Aller plus loin',
      summaryNote: '(Résumé, pas une citation.)',
      modelPage: '28',
      model: "Le modèle d'un pas de {m} minutes",
      modelText:
        '(projet SUM, livré le 2026-12-15) : pour un pas de {m} minutes, chaque paire de pôles reçoit un menu de trajets vélo + transports publics à des prix fixés trajet par trajet ; les voyageurs choisissent entre le menu, les seuls transports publics et la voiture.',
      defaults:
        "Valeur d'un usager CHF 8, jusqu'à 10 trajets montrés, prix le plus bas CHF 0.60 et récompense d'équilibre 0.5 sont les valeurs du paquet.",
      values: "Tarif {fare}, coût de la voiture, coût d'une course {cost} :",
      chained: "C'est une règle du démonstrateur ; le modèle est inchangé.",
      ruleTitle: 'La règle des deux côtés.',
      rule: 'Chaque compte de Jouer, votre journée comme celle au tarif unique, utilise la règle simplifiée du démonstrateur {rule}, pas le modèle de choix du chercheur. La recherche a fait sa comparaison avec un tarif unique de CHF 2 avec son propre modèle de choix.',
      ruleUnknown: 'la simulation',
      codeTitle: 'Les pourquoi, lus dans le code du modèle',
      codeNote: "(chacun retiré, non reformulé, si l'auteur du modèle dit qu'il est faux) :",
      code: {
        c1: 'p_off.py (p_needed) ; solver.py:365-374, :440-557',
        c2: 'solver.py:440-557 (niveau inférieur) ; p_off.py (plafond). Des prix fixés sans les choix des voyageurs, comme dans la recherche, ne sont pas dans le paquet ; le paquet plafonne chaque prix juste au-dessus de son prix de bascule.',
        c3: 'solver.py:373 ; p_off.py (max(P_bar, p_needed))',
        c4: 'solver.py:655-667. Les poids des calculs de la recherche ne sont pas connus.',
        c6: 'solver.py:655-667 ; instance/delta.py',
      },
      ledgerTitle: 'Registre de fidélité :',
      ledger:
        "25 lignes, en attente auprès de l'auteur du modèle (GAME-DESIGN.md § 9) : chaque pas tarifé seul ; les vélos au début de chaque pas ; la règle simplifiée ; les seuils vide/plein ; la journée au tarif unique simulée ; les trajets sans voyageur laissés de côté ; pas de « ne voyage pas » ; pas de camions ; les niveaux de demande fixés dans le Lab ; le modèle de choix de la recherche venu d'Allemagne ; une demande aléatoire ; la seule période {from}–{to} de la recherche ; le profit calculé par le démonstrateur ; vide ou plein est le compte de Jouer ; le rapport précède le modèle livré ; les valeurs par défaut du prix le plus bas ; la valeur d'un usager en francs ; les trajets montrés ; la taille de la récompense ; la journée enchaînée (b) ; les lectures du code ; le prix de bascule ; quitté la voiture / quitté les transports publics comptés en net ; les totaux de la journée.",
      lab: 'Ouvrir le Lab (en anglais) →',
    },
  },
  home: {
    header: {
      title: 'Tarification dynamique',
      tryIt: 'Essayer',
    },
    hero: {
      label: 'Comprendre',
      eyebrow: 'Pour les villes et les opérateurs de transport public',
      title:
        'Des prix de vélo par trajet, fixés pour amener plus de voyageurs au vélo et au transport public.',
      lead: "Un modèle de recherche du projet SUM propose à chaque trajet un prix vélo + transport public, selon ce que l'opérateur veut le plus. Les voyageurs l'acceptent ou non. Leurs choix décident combien prennent le vélo avec les transports publics.",
      points: [
        {
          title: 'Le problème',
          text: 'Pour chaque trajet, on compare le temps, le prix et les changements. Trop souvent la voiture gagne, et un tarif unique du vélo est le même sur chaque trajet.',
        },
        {
          title: "L'idée",
          text: "Vous dites ce qui compte : plus d'usagers, le profit de l'opérateur, des vélos là où il en faut. Le modèle choisit un prix pour chaque trajet, plus bas là où un vélo peut remplacer une voiture. Personne n'est forcé : les voyageurs choisissent toujours.",
        },
        {
          title: 'Un levier connu, un autre but',
          text: "Les billets d'avion suivent la demande pour remplir l'avion. Ici, le prix suit le trajet, pour retirer des voitures de la rue.",
        },
      ],
    },
    try: {
      title: 'Essayer',
      section: 'Deux entrées. Choisissez selon ce que vous voulez faire.',
    },
    play: {
      who: 'Environ 10 minutes · pour tous',
      title: 'Jouer : gérez les vélos partagés de la ville pendant une journée',
      button: 'Jouer →',
    },
    limits: {
      before: 'Un modèle de recherche de ',
      after:
        ", Inria INOCS, {run} sur une zone de Genève avec une demande simulée. Le chiffre ci-dessus vient des prix du modèle et d'une simulation des voyageurs, pas d'un essai dans la rue.",
      run: 'exécuté',
      runUnmodified: 'exécuté sans modification',
      placeholder: "Le nom de l'auteur n'est pas encore fourni",
    },
    visual: {
      noShowcase:
        "Pas encore de résultat sur cette page. Dans le Lab, ouvrez le résultat d'une version de tarification et choisissez « Use on the home page ».",
      error: "Le résultat n'a pas pu être chargé : l'API du démonstrateur n'a pas répondu.",
      legend:
        'Chaque ligne : un trajet entre deux pôles en transport public + vélo partagé, les seuls trajets que le modèle de tarification tarife. Couleur : prix moyen du vélo, du plus bas au plus haut · épaisseur : trajets à vélo. Calculé à partir des flux du modèle.',
    },
    footer: {
      statement: "Financé par l'Union européenne dans le cadre d'Horizon Europe, projet SUM.",
      markAlt: "Cofinancé par l'Union européenne (provisoire)",
      sourceBefore: 'Modèle de tarification : ',
      sourceAfter: ', Inria INOCS.',
      runUnmodified: 'Exécuté sans modification.',
      placeholder: "Le nom de l'auteur n'est pas encore fourni",
    },
  },
  claim: {
    public:
      "Chaque trajet a un prix au-dessus duquel son voyageur prend le tram ou la voiture. L'opérateur décide ce que vaut un usager et jusqu'où un prix peut descendre ; le modèle fixe alors le prix de chaque trajet sous cette limite, si bien que des voyageurs d'une même heure paient des prix différents, et davantage d'entre eux ont pris un vélo avec les transports publics qu'au tarif unique de CHF 2.",
    home: "Voyez la ville aujourd'hui, prenez les décisions de l'opérateur, regardez la journée, comparez.",
  },
};
