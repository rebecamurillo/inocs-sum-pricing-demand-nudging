// Every string of Play in English. This object is the key type: `fr.ts` must satisfy
// `PlayText`, so a missing French key fails `astro check` (PA-9). No `as const`: leaves are
// `string`, so French values type-check. Templates name their values `{name}` (domain/play-text).

export const en = {
  top: {
    home: '← Home',
    title: 'Play · Prices per trip',
    steps: 'Steps',
    language: 'Language',
    sample: 'Sample data',
    largeText: 'Larger text for a large screen',
    stepOf: 'Step {n} of 5 · {name}',
    done: 'Done: {conclusion}',
  },
  step: {
    // `time` is how long a step takes, written with its unit (never "1:00", read as an hour).
    '1': {
      name: 'The city today',
      time: '1 min',
      rhythm: 'Read → Try',
      heading: 'Step 1 · The city today',
    },
    '2': {
      name: 'Your decisions',
      time: '2 min',
      rhythm: 'Decide → Predict',
      heading: 'Your decisions, as the operator',
    },
    '3': { name: 'The day', time: '1 min 30 s', rhythm: 'Watch', heading: 'The day' },
    '4': {
      name: 'Compare',
      time: '2 min',
      rhythm: 'Predict → Compare',
      heading: 'Compare: your day against the other choices',
    },
    '5': {
      name: 'What it means',
      time: '3 min',
      rhythm: 'Predict → Reflect',
      heading: 'What it means',
    },
  },
  guard: {
    '2': 'Read the city first, or skip to your decisions',
    '3': 'Take your decisions and your prediction first',
    '4': 'Watch the day to its end first',
    '5': 'Compare first',
  },
  entry: {
    rhythm: 'Play · simulated data for {city}',
    title: 'You run the shared bikes of a city, with its public transport.',
    stake: 'First see the city as it is today; then decide; then watch the day.',
    stepsIntro: 'Five steps, about 10 minutes:',
    sources:
      "Every number in Play says where it comes from: the pricing model, a SIMULATION by the demonstrator, a value set in the Lab, the PhD committee report, August 2025, a reading of the model's code, or a real-world source.",
    note: 'Based on the PhD committee report of August 2025; to be reviewed against the latest research paper.',
    start: 'Start',
    continueAt: 'Continue at step {n} · {name}',
    startAgain: 'Start again',
  },
  hour: {
    hourly:
      "Each hour is priced on its own; the stations start each hour as the last one left them (demonstrator's simulation).",
    everyStep:
      "Each {m}-minute step is priced on its own; the stations start each step as the last one left them (demonstrator's simulation).",
  },
  city: {
    city: 'The centre of {city}, {r} km around {centre}',
    decimal: '.',
    intro:
      'You run the shared bikes of {city}, with its public transport. Before your board meets, see the city as it is today. Nothing here is scored.',
    factsTitle: '{city}, a working day',
    bikeLabel: 'The bike today',
    bikeDetail: 'per ride, up to 30 min, for everyone',
    tramLabel: 'A tram ticket',
    tramDetail: 'per journey',
    carLabel: 'The car',
    carValue: '≈ {c}',
    carDetail: 'for the example trip: fuel {fuel} + parking {parking}',
    rideLabel: 'A ride costs the operator',
    rideDetail: 'under this price, a ride loses money',
    networkLabel: 'The network',
    network: '{h} hubs · {s} stations · {d} docks · {b} bikes',
    networkDetail: 'bikes placed at {time}',
    demandLabel: 'Travellers through the day',
    demandHourly: 'Demand level by hour, 100 % = an ordinary hour.',
    demandEveryStep: 'Demand level by {m}-minute step, 100 % = an ordinary step.',
    demandChart: 'Demand level of each step, from {first} to {last}',
    travellers: '{n} travellers in the day.',
    collapsedFacts:
      'bike {f} up to 30 min · tram {pt} · car ≈ {c} · a ride costs {cost} · {h} hubs, {b} bikes',
    dayTitle: 'The day today, at a flat {f}',
    problem:
      'At {f} for everyone, {x} of 100 travellers take a bike with public transport, {y} drive. The operator makes {till} over the day. At the end of {time}, {e} of {n} stations are empty or full.',
    collapsedDay:
      '{x} of 100 on bike + PT, {y} drive · {till} · {e} of {n} stations empty or full at {time}',
    barCaption: 'Of 100 travellers, the whole day',
    barLabel:
      'Of 100 travellers: {x} bike with public transport, {o} public transport alone, {y} car',
    modeBike: 'bike + PT',
    modePt: 'public transport alone',
    modeCar: 'car',
    tillLabel: "Operator's result over the day (takings − {cost} a ride)",
    stationsLabel: 'Stations empty or full at the end of {time} (on the map)',
    stationsBusiestHourly:
      'Stations empty or full at the end of {time}, the busiest hour (on the map)',
    stationsBusiestEveryStep:
      'Stations empty or full at the end of {time}, the busiest {m}-minute step (on the map)',
    stationsEvening: "by {time}, {n} (demonstrator's simulation)",
    ofN: 'of {n}',
    travellerTitle: 'One traveller, at {time}',
    travellerAsk:
      'A traveller goes from {origin} to {destination} at {time}. Up to which bike price would they still take the bike?',
    travellerWays: 'A traveller goes from {origin} to {destination} at {time}. Three ways to go:',
    tryTrip: "Try one traveller's trip ↓",
    skip: 'Skip to your decisions →',
    takeDecisions: 'Take your decisions →',
    car: 'Car',
    carNote: 'fuel + parking',
    tramAlone: 'Tram alone',
    tramBike: 'Tram + bike',
    plusBike: '{fare} + the bike price',
    withBike: '{fare} + bike {bike}',
    minutes: '{n} min',
    sliderQuestion: 'Up to which bike price would you still take the bike?',
    sliderPrompt: 'Move the slider.',
    sliderLabel: 'Bike price, CHF',
    sliderToday: 'today {f}',
    modelMark: 'model: {p}',
    notScored: 'Not scored, not kept on your ticket.',
    reckoning:
      "The model reckons this traveller takes tram + bike up to a bike price of {p}; above it, {other} costs them less, minutes counted. At today's {f} they take {taken}.",
    otherPt: 'the tram alone',
    otherCar: 'the car',
    takesBike: 'tram + bike',
    takesPt: 'the tram',
    takesCar: 'the car',
    minutesSaved: 'Minutes count like money: tram + bike saves {n} minutes against {other}.',
    minutesLost: 'Minutes count like money: tram + bike takes {n} minutes more than {other}.',
    minutesSame: 'Minutes count like money: tram + bike takes about as long as {other}.',
    takeAway:
      'Each trip has a tipping price: above it, its traveller prefers the tram or the car. At a flat {f}, every trip pays the same.',
    mapEnd: 'End of {time}, flat {f}',
    mapCount: '{e} of {n} stations are empty or full.',
    legendStation: 'station: bikes of its docks',
    legendEmpty: 'empty at the end of {time}',
    legendFull: 'full at the end of {time}',
  },
  source: {
    donkey:
      "Donkey Republic, up to 30 minutes (operator's public price; PhD committee report, August 2025, p. 23)",
    modelValue: "Value used by the model (model's code; PhD committee report, August 2025, p. 21)",
    carCost:
      "Computed by the demonstrator from values used by the model (model's code; PhD committee report, August 2025, p. 21)",
    labSet: 'Set in the Lab (not measured)',
    reckoning:
      "Pricing model's reckoning · choice model of Kowald et al. (2022), estimated in Germany (PhD committee report, August 2025, p. 21)",
    code: "Read in the model's code",
    report: 'PhD committee report, August 2025, p. {n}',
    modelDefault: "Model's default",
  },
  take: {
    title: 'To take away',
  },
  decisions: {
    frame:
      'You do not set each price. You answer the board; the model then prices each trip, expecting how travellers will choose.',
    askedBy: 'Asked by: {role}',
    intends: 'Intends:',
    risks: 'Risks:',
    goDeeper: 'Go deeper',
    modelInput: 'Model input:',
    plan: 'Your plan',
    noEffect: 'no effect',
    p1Ask: 'Your prediction, before the day',
    p1Question:
      'Of 100 travellers today, how many will take a bike with public transport under your decisions? Today, at a flat {f}: {x}.',
    p1Today: '{x} · today, flat {f}',
    p1Label: 'Your prediction: travellers of 100 on bike + public transport',
    notAnswered: 'Not answered yet',
    notAnsweredValue: 'not answered',
    p1More: "Your answer: {n} of 100 (more than today's {x})",
    p1Same: "Your answer: {n} of 100 (the same as today's {x})",
    p1Fewer: "Your answer: {n} of 100 (fewer than today's {x})",
    answerBoard: 'Answer the board first',
    start: 'Start the day →',
    answerFirst: 'Answer {ids} and the prediction first',
    listSeparator: ', ',
    missingCell: 'No stored result for these decisions.',
    greyed:
      'With a lowest price of {floor} no ride is sold under its cost, so this question does not change your day.',
    takeAway:
      'The operator does not set each price. It decides what a rider is worth, how low a price may go, whether to reward bikes brought back and how many trips to show; the model then prices each trip, expecting how travellers will choose.',
    mapAsked: 'Asked at D3: stations empty or full at the end of {time}, at the flat {f}',
    mapCount: '{e} of {n}',
    legendEmpty: 'empty: no bike',
    legendFull: 'full: no free dock',
    legendOther: 'other stations',
  },
  // One entry per `label_key` of `manifest.board` (`board.d1` …); options by option id.
  board: {
    d1: {
      name: 'Worth of a rider',
      the: 'the worth of a rider',
      held: 'worth of a rider: {short}',
      role: "The city's mobility office",
      why: 'It asks for more travellers on bike + public transport.',
      question:
        'If rides may be sold under their cost, how much may we lose to win one more traveller on bike + public transport?',
      note: 'Applies only if the lowest price is under {cost}, the cost of a ride.',
      factCar: "The worked example's car trip: {min} min, {c} (fuel + parking).",
      factDrive: 'At {f}, {y} of 100 travellers drive.',
      options: {
        '0': {
          label: 'CHF 0',
          short: 'CHF 0',
          what: 'Never sell a ride under its cost',
          intends: 'Every ride pays for itself.',
          risks: 'Trips worth less than {cost} to their traveller are lost.',
        },
        '0p5': {
          label: 'CHF 0.50',
          short: 'CHF 0.50',
          what: 'Up to {v} per traveller',
          intends: 'Win some trips with a small loss.',
          risks: 'Some rides lose money.',
        },
        '8': {
          label: 'CHF 8',
          short: 'CHF 8',
          what: 'Up to {v} per traveller',
          intends: 'Win every trip the lowest price allows.',
          risks: 'Rides lose money wherever that wins a traveller.',
        },
      },
      input: 'ridership_weight',
      unit: "(the francs a traveller is worth to the model's score)",
      defaultValue: '8. The unit, francs per traveller,',
      source: "Read in the model's code",
    },
    d2: {
      name: 'Lowest price',
      the: 'the lowest price',
      held: 'lowest price: {short}',
      role: 'The finance officer',
      why: "Every ride sold under its cost is paid out of the operator's till.",
      question: "Each ride costs us {cost}. How low may a ride's price go?",
      factCost: 'One ride costs the operator {cost}.',
      factToday: 'Today a ride costs {f}, up to 30 min.',
      options: {
        '0': {
          label: 'CHF 0',
          short: 'CHF 0',
          what: 'Free rides allowed',
          intends: 'Draw travellers who would not pay.',
          risks: 'Each free ride costs {cost}.',
        },
        '0p5': {
          label: 'CHF 0.50',
          short: 'CHF 0.50',
          what: 'Under cost',
          intends: 'Sell just under cost to win trips that would not pay {cost}.',
          risks: 'Each ride at the floor loses {loss}.',
        },
        '1': {
          label: 'CHF 1.00',
          short: 'CHF 1.00',
          what: 'Every ride earns',
          intends: 'No ride is sold under its cost.',
          risks: 'Some travellers may not pay that much.',
        },
      },
      input: 'P_bar',
      unit: '(CHF per ride)',
      defaultValue: '0.60, not offered here.',
      source: 'PhD committee report, August 2025, p. 24',
    },
    d3: {
      name: 'Reward for bikes brought back',
      the: 'the reward for bikes brought back',
      held: 'reward for bikes brought back: {short}',
      role: 'The operations lead',
      why: 'A station with no bike or no free dock turns a traveller away.',
      question: 'Some stations run empty at {time}. Do we pay travellers to bring bikes back?',
      factStations:
        'At {f}, {e} of {n} stations are empty or full at the end of {time} (on the map).',
      factClimb:
        "At {f}, stations empty or full go from {a} at {t0} to {b} at {t1} (demonstrator's simulation).",
      factBusiestHourly: '{time} is the busiest hour: demand {d} %.',
      factBusiestEveryStep: '{time} is the busiest {m}-minute step: demand {d} %.',
      yesTag: 'size set with the researcher',
      options: {
        no: {
          label: 'No',
          short: 'No',
          what: 'No bonus',
          intends: 'Keep prices about travellers only.',
          risks: 'Stations short of bikes stay short.',
        },
        yes: {
          label: 'Yes',
          short: 'Yes',
          what: 'A bonus on rides that refill a short station',
          intends: "Let travellers do the trucks' work.",
          risks:
            'Trips that take bikes from short stations may be dropped; some refilling rides are sold under cost.',
        },
      },
      input: 'theta',
      unit: '(No · Yes)',
      defaultValue:
        '0.5. Bonus per bike leg: θ × (fill of pick-up station − fill of drop-off station),',
      source: "Read in the model's code",
    },
    d4: {
      name: 'Trips shown',
      the: 'the trips shown',
      held: 'trips shown: {short}',
      role: "The app's product owner",
      why: 'What the app shows is all a traveller can choose from.',
      question: 'How many bike trips do we show a traveller?',
      factTrips: {
        one: "The worked example's journey, {origin} → {destination}, has {k} bike trip.",
        other: "The worked example's journey, {origin} → {destination}, has {k} bike trips.",
      },
      options: {
        '1': {
          label: 'One',
          short: 'One',
          what: 'The model picks it',
          intends: 'A simple app screen.',
          risks: 'Fewer ways to win a traveller.',
        },
        '3': {
          label: 'Three',
          short: 'Three',
          what: 'A short choice',
          intends: 'A short choice on a phone.',
          risks: 'A trip a traveller would take may be left out.',
        },
        '10': {
          label: 'All',
          short: 'All',
          what: 'Up to {n}',
          intends: 'Every way to win a traveller.',
          risks: 'A long list on a phone.',
        },
      },
      input: 'max_displayed_alternatives',
      unit: '(bike trips shown)',
      defaultValue: '10.',
      source: 'PhD committee report, August 2025, p. 28',
    },
    d5: {
      name: 'More bikes',
      the: 'the bikes at the start',
      held: 'bikes at the start: {short}',
      role: 'The board',
      why: 'A station with no bike turns a traveller away; a bike costs money to buy and to place.',
      question: 'Should we buy more bikes?',
      factBikes: '{b} bikes and {d} docks at the start of the day.',
      options: {
        today: {
          label: 'As today',
          short: 'As today',
          what: "The city's bikes",
          intends: 'Keep the bikes the city has.',
          risks: 'Stations that run empty stay empty.',
        },
        more: {
          label: '50 % more bikes at the start of the day, placed as today',
          short: '50 % more',
          what: 'More bikes where they stand today',
          intends: 'More bikes where travellers start.',
          risks: 'More bikes to buy and to place.',
        },
      },
      input: 'inventory_level',
      unit: '(the bikes at the start of the day)',
      defaultValue: "today's bikes.",
      source: "Read in the model's code",
    },
  },
  scenario: {
    label: 'Scenario',
    working: 'A working day',
    integrated: 'An integrated ticket',
  },
  pill: {
    model: "Pricing model's result",
    simulation: 'SIMULATION · rule {rule}, provisional',
    simulationRounded: 'SIMULATION · shares rounded to add up to 100',
    simulationNoRule: 'SIMULATION',
    demonstrator: 'Computed by the demonstrator',
    flatPrice: 'Flat price set in the Lab: CHF {f} per ride',
    labInput: 'Set in the Lab',
    realCity: 'Real cities · source: {source}, read {date}',
    realCityNoSource: 'Real cities',
    sample: 'Sample data · {label}',
    decimal: '.',
  },
  state: {
    loading: "Loading Play's results.",
    loadFailed: 'Play could not load its results. Try again.',
    retry: 'Try again',
    missingStep: 'No stored result for {time}.',
  },
  // S-5 The day (story p3-3). Times, step lengths and the flat price are values from the bundle.
  day: {
    intro: 'Your decisions run the city for a day, {from} to {to}, in {n} steps of {m} minutes.',
    seeTitle: 'What you will see',
    seeMoves:
      'Travellers move between the hubs: green bike + public transport, violet public transport alone, orange car.',
    seeGauges: 'Each station is a small gauge of bikes; a triangle when empty, a square when full.',
    seeCounters: "Beside the map, the day's counters, against the same day at a flat {f}.",
    stops: {
      stops: 'The day stops at {list}.',
      traveller: '{time} (one traveller)',
      quietHourly: '{time} (a quiet hour)',
      quietEveryStep: '{time} (a quiet {m}-minute step)',
      evening: '{time} (the evening)',
      listSeparator: ', ',
      lastSeparator: ' and ',
    },
    keys: 'Tap a station or a line to read it. Space: play / pause; ← →: step.',
    start: '▶ Start the day',
    loading: "Loading the day's results.",
    missingCell: 'No stored result for these decisions.',
    soFar: 'So far today',
    soFarSpan: '{from} → {to}',
    counterPtBike: 'travellers on bike + public transport',
    counterPtOnly: 'on public transport alone',
    counterCar: 'in a car',
    counterTill: "operator's till (takings − costs)",
    badgePtBike: 'B+T',
    badgePtOnly: 'T',
    badgeCar: 'Car',
    badgeTill: 'CHF',
    atFlat: 'at {f}',
    nowTitle: 'This step · {from}–{to}',
    demand: 'Demand {d} %',
    stationsNow: 'Stations empty or full now: {y} yours · {flat} at {f}',
    legend: 'Legend',
    legendPtBike: 'bike + public transport',
    legendPtOnly: 'public transport alone',
    legendCar: 'car',
    legendStation: 'station: bikes / docks',
    legendEmpty: 'empty',
    legendFull: 'full',
    legendText:
      "Each mark is 10 travellers. Their movement inside a step is drawn from that step's totals, not tracked travellers or measured minutes.",
    legendPill: "SIMULATION · demonstrator's simulation",
    mapYours: 'Map of {city}: travellers moving between hubs, stations as gauges',
    mapFlat: 'Map of {city} at the flat {f}',
    view: 'Map shows',
    viewYours: 'Your decisions',
    viewFlat: 'Flat {f}',
    sideBySide: 'Side by side',
    play: 'Play',
    pause: 'Pause',
    speed: 'Speed',
    previous: 'Previous step',
    next: 'Next step',
    timeline: 'Time of day',
    drawer: 'Charts through the day',
    chartRiders: 'Bike + public transport, of 100 travellers, each step',
    chartStations: 'Stations empty or full at the end of each step',
    chartKey: 'yours, ink · flat {f}, grey · each step on its own, never added up',
    // A station has no name in the bundle: it is named by the hub nearest to it, never by its id.
    station: 'Station: {b} bikes, {c} docks',
    stationNear: 'Station near {hub}: {b} bikes, {c} docks',
    stationNearN: 'Station {n} near {hub}: {b} bikes, {c} docks',
    stationEmpty: 'empty',
    stationFull: 'full',
    stationHistory: 'Stock at the end of each step so far; 0 empty, {c} full.',
    line: '{origin} → {destination}',
    lineTitle: '{origin} → {destination} · step at {time}',
    travellers: 'Travellers',
    yours: 'yours',
    flat: 'flat {f}',
    modePtBike: 'bike + PT',
    modePtOnly: 'PT alone',
    modeCar: 'car',
    offers: 'Bike trips offered',
    noOffer: 'No bike trip offered at this step.',
    bikePrice: 'bike price {p}',
    close: 'Close',
    // The stops and the end of the day (story p3-4). Times, prices and step lengths are values.
    stop: {
      head: '{time} · {what}',
      travellerHead: 'Stop: one traveller',
      quietHead: { hourly: 'Stop: a quiet hour', everyStep: 'Stop: a quiet {m}-minute step' },
      eveningHead: 'Stop: the evening',
      travellerTitle: 'A traveller goes from {origin} to {destination}',
      menuIntro:
        'The menu your decisions wrote: the bike trips that carried travellers of this pair, each bike price beside the flat {f}.',
      question: 'Which trip do you take?',
      legs: { BICYCLE: 'Bike', BUS: 'Bus', TRAM: 'Tram', RAIL: 'Train' },
      tripMinutes: '{n} min · bike + ticket {fare}',
      minutes: '{n} min',
      bike: 'bike',
      flatDiff: 'flat: {f} · {diff}',
      difference: '{x}, {word}',
      less: 'less',
      more: 'more',
      same: 'same',
      beats: 'Up to {p} this trip still beats {other}.',
      other: { pt_only: 'the tram', car: 'the car' },
      ptAlone: 'Public transport alone',
      ptAloneNote: 'ticket, not moved by bike prices',
      car: 'The car',
      carNote: 'fuel + parking',
      take: 'Take this trip',
      takeOther: { pt_only: 'Take public transport alone', car: 'Take the car' },
      pickFirst: 'Pick a trip first',
      noOffer: 'No bike trip carried a traveller of this pair at {time}.',
      consequence:
        'You pay {total} in all (bike {q} + ticket {fare}; {diff}, against the flat price) and take {t} min.',
      consequenceBike: 'The bike costs {q}; the trip takes {t} min.',
      consequencePt: 'Public transport alone: {pt}, {t2} min.',
      consequenceCar: 'The car: {c}, {t3} min.',
      declined: {
        pt_only: 'You take public transport alone: {pt}, {t2} min.',
        car: 'You take the car: {c}, {t3} min.',
      },
      declinedBike:
        'The bike trip you left, {trip}: {total} in all (bike {q} + ticket {fare}), {t} min.',
      declinedBikeOnly: 'The bike trip you left, {trip}: bike {q}, {t} min.',
      r1Declined:
        'Of the {n} simulated travellers of this pair at {time}, {b} took a bike trip, {p} public transport alone and {c} the car.',
      simulated:
        'Your one trip is not in the simulation; the {n} simulated travellers of this pair are.',
      think: 'To think about',
      r1Default:
        'This trip saves its traveller {t} minutes against {other}; the model reckons it worth up to {p} on the bike, and priced it at {q}.',
      r1DefaultNoWorth:
        'This trip saves its traveller {t} minutes against {other}; the model priced it at {q}.',
      r1Price: 'The model priced this trip at {q}.',
      r1Worth: 'The model reckons this trip worth up to {p} on the bike, and priced it at {q}.',
      r1FlatLossOther: 'At a flat {f} this traveller takes {other}.',
      r1FlatLoss:
        'At a flat {f} this traveller takes {other}: the bike saves {t} minutes, worth about {p} to them.',
      r1FlatLossNoWorth: 'At a flat {f} this traveller takes {other}: the bike saves {t} minutes.',
      // What the price did is a count of the simulated travellers, never "won the trip".
      r1Took:
        'The model priced it at {q}: {b} of the {n} simulated travellers of this pair took a bike trip at {time}.',
      r1Priced: 'The model priced it at {q}.',
      r1Range: {
        hourly: 'At this hour the bike prices offered run from {lo} to {hi}.',
        everyStep: 'At this {m}-minute step the bike prices offered run from {lo} to {hi}.',
      },
      r1RangeOne: {
        hourly: 'At this hour every bike price offered is {lo}.',
        everyStep: 'At this {m}-minute step every bike price offered is {lo}.',
      },
      // Said only when the stored prices of this pair's trips rise with what each trip saves.
      r1Follows: {
        hourly: 'Each follows what its trip saves, not how busy the hour is.',
        everyStep: 'Each follows what its trip saves, not how busy the step is.',
      },
      r1Skipped: 'No trip was picked at {time}: no bike trip carried a traveller of this pair.',
      sameTrip: 'The same trip at the other steps:',
      sameTripAt: '{time} {q}',
      noMove: "The model prices each step's trips; it does not move departures.",
      quietTitle: { hourly: '{time}, a quiet hour', everyStep: '{time}, a quiet {m}-minute step' },
      quietDemand: 'Demand {d} % of the usual, against {d0} % at {time}.',
      quietTrip: 'Your trip of {time}, at {now}',
      quietPrice: '{trip} · bike {q} (flat: {f}) · at {time}: {then}',
      r3Same: {
        hourly: 'Fewer travellers this hour, and this trip costs {q}, as at {time}.',
        everyStep: 'Fewer travellers this {m}-minute step, and this trip costs {q}, as at {time}.',
      },
      r3SameAs: 'This trip costs {q}, as at {time}.',
      r3SameWhy: 'What the trip saves did not change, so neither did its price.',
      r3Different: 'This trip costs {now} now, {then} at {time}.',
      r3Short: {
        one: 'At {time} {k} station ran short, and the model priced the bikes it had for the travellers who would pay most.',
        other:
          'At {time} {k} stations ran short, and the model priced the bikes it had for the travellers who would pay most.',
      },
      r3ShortOnly: {
        one: 'At {time} {k} station ran short.',
        other: 'At {time} {k} stations ran short.',
      },
      eveningTitle: '{time}, the evening',
      eveningDemand: 'Demand {d} % of the usual.',
      r4: {
        one: 'By {time} the stations hold what the day left: {k} started this step short of bikes ({k0} on the flat day).',
        other:
          'By {time} the stations hold what the day left: {k} started this step short of bikes ({k0} on the flat day).',
      },
      r4NoFlat: {
        one: 'By {time} the stations hold what the day left: {k} started this step short of bikes.',
        other:
          'By {time} the stations hold what the day left: {k} started this step short of bikes.',
      },
      r4Reward: 'Rides that took a bike to an emptier station earned the reward all day.',
      ringed: {
        one: 'The station is ringed on the map.',
        other: 'The {n} stations are ringed on the map.',
      },
      continue: 'Continue the day ▶',
    },
    end: {
      head: 'End of the day',
      riders: 'Of 100 travellers today, {a} rode a bike with public transport ({b} at {f}).',
      // The riders of 100 are a rounded share; this line gives the travellers behind them, so a
      // difference of a few travellers never contradicts an equal count of 100.
      headcount: 'In travellers: {y} of {total}, against {y0} at {f}.',
      ridersBoth: 'Of the {n} new riders, {c} left a car and {p} left public transport alone.',
      ridersCar: {
        one: 'The {n} new rider left a car.',
        other: 'Of the {n} new riders, {c} left a car.',
      },
      ridersPt: {
        one: 'The {n} new rider left public transport alone.',
        other: 'Of the {n} new riders, {p} left public transport alone.',
      },
      ridersNew: { one: '{n} new rider.', other: '{n} new riders.' },
      moreCar: {
        one: '{k} more traveller than at {f} took the car.',
        other: '{k} more travellers than at {f} took the car.',
      },
      morePt: {
        one: '{k} more traveller than at {f} took public transport alone.',
        other: '{k} more travellers than at {f} took public transport alone.',
      },
      same: 'Your decisions brought as many riders as at {f} today.',
      fewer: 'Your decisions brought fewer riders than at {f} today.',
      till: 'The operator made {r} ({r0} at {f}).',
      stations:
        'Stations empty or full stayed between {lo} and {hi} all day ({lo0} to {hi0} at {f}).',
      stationsYours: 'Stations empty or full stayed between {lo} and {hi} all day.',
      footnote:
        "New riders are counted pair by pair, as the difference with the flat day (net). The PhD committee report, August 2025 (p. 23) does not state fewer car trips than at {f}; this count is Play's own.",
      ownResult: "Play's own result, not in the report",
      answer:
        'You said {answer}. Over the day the simulation gives {m} with your decisions and {f1} at the flat price.',
      answerSame: 'Your answer is the same as the result.',
      answerMore: 'Your answer is {d} more than the result.',
      answerFewer: 'Your answer is {d} fewer than the result.',
      answerClose: 'That is close: within {k} of 100.',
      noAnswer: 'You did not answer P-1.',
      takeMore:
        'Priced trip by trip, more travellers take bike + public transport than at a flat {f}.',
      takeSame:
        'Priced trip by trip, {m} of 100 travellers take bike + public transport today, the same count of 100 as at a flat {f}.',
      // Beside an equal count of 100, when the travellers behind it differ.
      takeSameCount: 'In travellers the two days differ by {n} of {total}.',
      takeFewer:
        'Priced trip by trip, fewer travellers take bike + public transport than at a flat {f} today: {m} of 100 against {f1}.',
      takeTill: {
        more: "The operator's till ends higher: {r} against {r0}.",
        same: "The operator's till ends the same: {r}.",
        fewer: "The operator's till ends lower: {r} against {r0}.",
      },
      takeResearch:
        "The research's finding of more travellers is about its whole network, not every setting.",
      takeNote:
        "The research compared its prices with a flat {f} using its own model of how travellers choose; Play uses the demonstrator's simplified rule on both sides. The research's Geneva numbers cover one morning, on generated demand.",
      reportPages: '22-23',
      compare: 'Compare →',
    },
  },
  // S-6 Compare by one lever (story p3-5). Times, step lengths, prices, counts and the names of the
  // decisions are values from the bundle; the causes are fixed claims read in the model's code.
  compare: {
    sub: 'The same travellers, the same city, a whole day. Each row is a day.',
    toDecisions: 'Your decisions →',
    p2Ask: 'Your prediction, before the comparison',
    p2Question: 'Which of your decisions moved the number of riders most?',
    p2None: 'None moved it much',
    p2See: 'See what the simulation gives',
    p2Pick: 'Pick an answer first',
    p2Answer: 'You said {d}. In Play today, {dStar} moved riders most: from {x1} to {x2} of 100.',
    p2AnswerTie:
      'You said {d}. In Play today, {dStar} moved riders by as much, more than the others.',
    p2AnswerNone: 'You said {d}. In Play today, no decision moved riders.',
    p2NoneSaid: 'none moved it much',
    p2NoResult: 'No stored result for this day.',
    close: 'Close to what the simulation gives.',
    other: 'The simulation gives something else.',
    spread: 'How far each decision moved riders, of 100, the others held: {list}.',
    spreadItem: '{name} {min}–{max}',
    separator: ' · ',
    answerSeparator: '; ',
    compareBy: 'Compare by:',
    held: 'Other decisions held at yours: {list}. The rows differ by {lever} only.',
    heldNone: 'The rows differ by {lever} only.',
    rowFlat: 'Today, flat {f}',
    rowFlatSub: '{f} for every ride',
    rowYours: 'Your day',
    rowOption: '{label} · {what}',
    rowSay: '{name}: {label}',
    gap: 'No stored result for this day.',
    added: '{n} more bikes; {m} would not fit in their station.',
    addedFit: '{n} more bikes.',
    who: {
      title: 'Who rides what?',
      caption: 'of 100 travellers over the day, by what they take',
      label: '{row}: {x} bike + PT, {o} PT alone, {y} car, of 100',
      answer: '{row}: {n} of 100 on bike + public transport',
      today: 'Today: {n}.',
    },
    price: {
      title: 'What does a traveller pay for the bike?',
      caption: "mean bike price per ride, against today's {f}",
      answer: '{row}: {price} a ride for the bike',
      foot: 'Dashed line: today, {f} per ride up to 30 min',
    },
    earn: {
      title: 'What does the operator earn over the day?',
      caption: 'takings − {cost} per ride, {first}–{last}',
      answer: '{row} earns {till}',
      today: 'Today: {till}.',
      foot: "Computed from the model's prices and the simulated riders; a ride costs the operator {cost}",
    },
    stations: {
      title: 'Do stations run empty or full through the day?',
      caption:
        'stations empty or full at the end of each {step}, {first}–{last}, of {s} · same scale on every row · never summed',
      stepHourly: 'hour',
      stepEvery: '{m}-minute step',
      most: 'most: {n} at {time}',
      answer: '{row} stays between {lo} and {hi}',
      today: 'At {f}, up to {hi}.',
    },
    // One cause per lever and chart (the mockup's wording): a mechanism of the model, no value.
    cause: {
      d1: {
        who: 'At {lowest} the model sells no ride under its cost; above it, it sells some at a loss to win the trip.',
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: "The model's score is worth of a rider × riders + takings − {cost} per bike leg (+ the reward): what it adds in riders it can pay for in takings.",
        stations:
          "Stations count in the model's score only through the reward for bikes brought back; otherwise their count follows where the extra riders go.",
      },
      d2: {
        who: 'A trip can be won only if its tipping price is at or above the lowest price allowed: each step up in the floor loses every trip whose tipping price lies under it.',
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: 'At {lowest} the model wins trips at prices near zero, each costing {cost} a ride; at {highest} the trips that would pay less are lost.',
        stations:
          "Stations count in the model's score only through the reward for bikes brought back; otherwise their count follows where the extra riders go.",
      },
      d3: {
        who: 'The reward changes which trips are offered, not the price of a trip that is won.',
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: "The bonus counts in the model's score, not in the till: the model gives up takings to move bikes.",
        stations:
          'The reward changes which trips the model offers: a ride that refills a short station may be sold under cost to win it; a ride that empties one may be dropped.',
      },
      d4: {
        who: 'The model chooses which trips to show; a traveller chooses only among the trips shown.',
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: "The model's score is worth of a rider × riders + takings − {cost} per bike leg (+ the reward): what it adds in riders it can pay for in takings.",
        stations:
          "Stations count in the model's score only through the reward for bikes brought back; otherwise their count follows where the extra riders go.",
      },
      d5: {
        who: 'Only the bikes at the start differ; the extra bikes are placed as today.',
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: "The model's score is worth of a rider × riders + takings − {cost} per bike leg (+ the reward): what it adds in riders it can pay for in takings.",
        stations:
          'More bikes at the start fill the stations that would run empty, where they stand today.',
      },
      city: {
        who: 'The car costs more, so more trips are worth taking by bike + public transport.',
        // When neither day has a traveller in a car, no rider can have left one (fix list 16).
        whoNoCar:
          "Nobody drives on either day, so no traveller left a car. The gap comes from the demonstrator's simplified rule: it rates each price against the dearest way a traveller has, the car, so a dearer car makes the bike's price weigh less against public transport alone. It is a property of that rule, not a finding of the research.",
        price:
          "The model prices each trip it wins at its traveller's tipping price, never under the lowest price.",
        earn: "The model's score is worth of a rider × riders + takings − {cost} per bike leg (+ the reward): what it adds in riders it can pay for in takings.",
        stations:
          "Stations count in the model's score only through the reward for bikes brought back; otherwise their count follows where the extra riders go.",
      },
    },
    // R-2 per lever (GAME-DESIGN § 7), one entry per decision id of the board.
    r2: {
      d1: {
        default:
          'At {lowest} the model sells no ride under its cost; above it, it sells some at a loss to win the trip.',
        same: 'Same travellers, same lowest price. Only what you would lose per traveller differs. At {floor} a ride can lose at most {loss}, so {a} and {b} give the same day.',
        sameNoLoss:
          'Same travellers, same lowest price. Only what you would lose per traveller differs. At {floor}, {a} and {b} give the same day.',
      },
      d2: {
        default:
          'Same travellers, same worth of a rider. Only the lowest price differs. Free rides fill more bikes, but each costs the operator {cost}; at {highest} the trips that would pay less are lost. Look at what each one earns.',
        research:
          'In the research, the most profit came at a lowest price under the cost of a ride.',
        play: 'Here the most profit came at {option}.',
        playTie: 'Here {options} earned the same, more than any other.',
        playAllTie: 'Here {options} earned the same.',
      },
      d3: {
        default:
          'Only the balance reward differs. Rides that take a bike from a fuller station to an emptier one earn a bonus. It changes which trips are offered, not the price of a trip that is won.',
      },
      d4: {
        default: 'Only the number of trips shown differs. The model chooses which trips to show.',
        pair: '{origin} → {destination} at {time}',
        line: '{row}: {trips}',
        trip: '{trip}, {status}',
        carried: 'offered at {q} (flat: {f})',
        nobody: 'Offered at {q}, nobody takes it',
        notOffered: 'Not offered',
      },
      d5: {
        default: 'Only the bikes at the start differ; the extra bikes are placed as today.',
      },
    },
    // T-S6 is chosen from the days on screen: the research's sentence stands alone only when no
    // day has both the most riders and the most profit.
    takeAway: 'No decision wins everything: what brings riders costs profit, and the reverse.',
    takeBoth: {
      one: 'Here the most riders and the most profit are on the same day: {a}.',
      other: 'Here the most riders and the most profit are on the same days: {a}.',
    },
    takeBothMany: 'Here {n} of the {total} days have both the most riders and the most profit.',
    takeResearch: 'In the research, what brings riders costs profit, and the reverse.',
    takePlay: 'Here, {d} moved riders most.',
    takePlayTie: 'Here, {d} moved riders by as much, more than the others.',
    takePlayNone: 'Here, no decision moved riders.',
    reportPage: '28',
    city: {
      title: 'What if the city…',
      sub: 'The operator sets the prices; the city sets parking and tickets.',
      open: 'Open its charts →',
      close: 'Close its charts',
      held: 'Shown on the reference setting, not on yours. The two rows differ by {card} only.',
      answer:
        '{card}: {n} of 100 on bike + public transport, against {n0} on the reference setting.',
      integratedTitle: 'An integrated ticket',
      integratedSub: 'One ticket for the bike and public transport.',
    },
    deeper: {
      summary: 'Go deeper: riders against profit, and all the numbers',
      picture: "Riders against the operator's result, one dot per day",
      pictureSub: 'Every day of the lever rows above, your decisions held except one.',
      dotMany: '{a} +{n}',
      axisRiders: 'bike + PT, of 100',
      axisResult: "operator's result",
      apart:
        'No day has both the most riders and the most profit: {a} has the most riders ({r} of 100), {b} the most profit ({p}).',
      both: '{a} has both the most riders and the most profit.',
      mostRiders: 'Most riders: {a} ({r} of 100).',
      mostRidersTie: 'Most riders, the same on {a}: {r} of 100.',
      mostProfit: 'Most profit: {b} ({p}).',
      mostProfitTie: 'Most profit, the same on {b}: {p}.',
      mostRidersMany: 'Most riders: {r} of 100, the same on {n} of the {total} days.',
      mostProfitMany: 'Most profit: {p}, the same on {n} of the {total} days.',
      table: 'All the numbers (Advanced view)',
      day: 'Day',
      differs: 'Differs from yours by',
      ptBike: 'Bike + PT',
      ptOnly: 'PT alone',
      car: 'Car',
      price: 'Mean bike price',
      result: "Operator's result",
      stations: 'Stations empty or full, highest step',
      yours: 'yours',
      flat: 'a flat {f} for every ride',
      only: '{name} only',
      reference: 'the reference setting',
    },
    map: {
      caption: 'Stations at the end of',
      time: 'Time on the map',
      rows: 'Day on the map',
      empty: 'empty',
      full: 'full',
      usable: 'usable',
    },
    next: 'Next: what it means →',
    answerFirst: 'Answer first',
  },
  // One entry per `label_key` of `manifest.extra_days` (`extra.model_default` …).
  extra: {
    model_default: {
      title: "The model's default setting",
      row: "Model's default setting",
      sub: "the model's own setting",
      shownOn: "Shown on the model's default setting, not on yours.",
    },
    city_parking_5: {
      title: 'Raise car parking to {fee}',
      row: 'Default setting + parking {fee}',
      sub: "the car's parking only",
      differs: "the car's parking",
    },
  },
  ticket: {
    title: 'Your ticket:',
    flat: 'Today, flat {f}:',
    flatBike: '{x} of 100 bike + PT',
    flatDrive: '{y} drive',
    flatStations: '{e} stations at {time}',
    next: 'Your decisions: next',
    p1: 'P-1',
    p1Value: '{n} (today: {x})',
    pick: 'Pick at {time}',
    p2: 'P-2',
    none: '—',
    noEffect: 'no effect',
    button: 'Your ticket ▾',
    pickTrip: '{trip} · {q}, in all {total} (flat: {flatTotal})',
    pickSkipped: 'no bike trip carried a traveller',
    pickOther: { pt_only: 'public transport alone, no bike', car: 'the car, no bike' },
    p1Simulation: ' · simulation {m}; flat {f1}',
    p2Value: '{d} · Play: {dStar}',
    p2Tie: '{d} · Play: {dStar}, by as much',
    p2NoneMoved: '{d} · Play: no decision moved riders',
  },
  footer: {
    statement: 'Co-funded by the European Union. SUM project.',
    markAlt: 'Co-funded by the European Union (placeholder)',
    data: 'Simulated data for {city} · no figure here is measured',
  },
  map: {
    label: 'Map of the Play city, {city}',
    cityCaption: 'The centre of {city}',
    cityCount: '{h} hubs · {s} stations',
    legendStation: 'bike station',
  },
  // S-7 What it means (story p3-6). Times, step lengths, prices, counts, places and the names of
  // the decisions are values from the bundle. The research's sentences are the mockup's (checked
  // against the report, SPEC § Citing); its own figures (a flat CHF 2, its floors, its period)
  // are the report's, not the bundle's.
  debrief: {
    p3Ask: 'Your prediction, before who pays',
    p3Question:
      'Over the day, {first}–{last}, under your decisions, who pays more for the bike than at the flat {f}?',
    p3: {
      nobody: 'Nobody: everyone pays less',
      some: 'Travellers from some places pay more, from others less',
      everyone: 'Everyone pays more',
    },
    p3Said: {
      nobody: 'nobody pays more',
      some: 'some places pay more, others less',
      everyone: 'everyone pays more',
    },
    p3See: 'See what the simulation gives',
    p3Pick: 'Pick an answer first',
    after:
      'After your answer: who pays more, who pays less; what the research found; real cities; limits; your ticket.',
    who: {
      title: 'Who pays more, who pays less',
      answer:
        'You said {answer}. The simulation gives {result}: over the day, {more} of the {riders} bike + public transport riders starting from these {k} places pay more for the bike than at {f}, {less} pay less.',
      close: 'Close to what the simulation gives.',
      other: 'The simulation gives something else.',
      noResult: 'No stored result of who pays more or less for this day.',
      from: 'Starting from',
      more: 'More than at {f}',
      less: 'Less than at {f}',
      rowMore: { one: '{n} pays more', other: '{n} pay more' },
      rowLess: { one: '{n} pays less', other: '{n} pay less' },
      sum: 'These {k} places',
      signsBoth:
        'From {more} travellers pay more on average than at {f}; from {less} they pay less on average.',
      signsMore: 'From {more} travellers pay more on average than at {f}.',
      signsLess: 'From {less} travellers pay less on average than at {f}.',
      listSeparator: ', ',
      lastSeparator: ' and ',
      why: {
        hourly:
          'Those who pay more make the trips that save the most minutes against the tram or the car: each price follows what its trip saves its traveller, not how busy the hour is.',
        everyStep:
          'Those who pay more make the trips that save the most minutes against the tram or the car: each price follows what its trip saves its traveller, not how busy the step is.',
      },
      context:
        '{first}–{last} · your decisions ({decisions}) · bike + public transport riders only · the {k} starting places with the most bike riders · the same trips at {f} per bike ride.',
      contextSeparator: ', ',
      absent:
        'Who pays more and who pays less cannot be told apart by starting place on this day, so that part is left out.',
    },
    whyTitle: "Why, read in the model's code",
    research: {
      title: 'What the research found',
      sub: "Each sentence of the research with its page; under it, where one exists, the why read in the model's code, kept apart until the model's author confirms it.",
      seen: 'Seen in Play',
      notShown: 'In the report, not shown in Play',
      open: 'Still open',
      own: "Play's own, not in the report",
    },
    // The printed page of each sentence in the PhD committee report, August 2025.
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
      c1: 'Against a flat CHF 2 per bike ride on the same travellers, prices set trip by trip put more travellers on bike + public transport.',
      c6: 'The same model serves different goals by changing what it counts most; profit and riders pull against each other.',
      c3: 'Free rides bring the most riders; a higher lowest price brings fewer.',
      c4: 'In the research, the most profit came at a lowest price of CHF 0.50, under the cost of a ride.',
      c4Play: 'Play found the same.',
      c4Here: 'Here the most profit came at {option}.',
      c4Tie: 'Here {options} earned the same, more than any other.',
      c4AllTie: 'Here {options} earned the same.',
      c1Play: {
        more: 'Your day: {m} of 100 on bike + public transport, {f1} at the flat {f}.',
        same: 'Your day gave the same count as the flat {f}: {m} of 100 on bike + public transport.',
        fewer: 'Your day gave fewer: {m} of 100 on bike + public transport, {f1} at the flat {f}.',
      },
      menu: 'The model also chooses which trips to offer, and that nudges travellers.',
      c2: 'Prices set without expecting how travellers choose go to the top of the price range; offered to travellers who choose, they leave very few on bike + public transport.',
      c7: 'The results depend heavily on how travellers are assumed to choose: the research used a choice model estimated in Germany and calls for a local one; the largest networks tested did not solve within two hours.',
      c5: 'More bikes at the start change little.',
      c8: 'How far prices can replace trucks moving bikes, without stations running out.',
      c8Play:
        "Play's day carries bikes {across} by its own rule; it does not answer this question.",
    },
    why: {
      c1: 'The model prices each trip just under the price at which its traveller would take the tram or the car instead. A flat {f} loses every trip whose tipping price is under {f}; the model can win those trips with a lower price, down to the floor.',
      c6: "The model's score is: worth of a rider × riders + takings − {cost} per bike leg + a balance bonus of θ × (fill of pick-up − fill of drop-off) per bike leg. The worth of a rider is in francs: it says how much profit the operator gives up for one more rider. It changes which trips are won and shown, not the price of a trip that is won: a won trip keeps its tipping price.",
      c3: 'A trip can be won only if its tipping price is at or above the lowest price allowed: each step up in the floor loses every trip whose tipping price lies under it.',
      c4: "Each rider adds its worth to the model's score. At a floor of CHF 0.50, trips that pay 0.50–{costNumber} are sold at a small loss the rider's worth repays; at CHF 1.00 trips that would pay {costNumber}–1.00 are lost; at CHF 0 the model wins trips at prices near zero, each costing {cost} a ride.",
      c2: "In the model, only the travellers' answer keeps a price under the top of its range; take that answer out and a revenue-seeking price goes to the top, above most tipping prices.",
    },
    across: { hourly: 'from hour to hour', everyStep: 'from one {m}-minute step to the next' },
    stepWord: { hourly: 'hour', everyStep: '{m}-minute step' },
    own: {
      // Counts of travellers, written without a noun that would have to agree with {n}.
      newRiders:
        'New riders, in travellers: {n}; {car} left a car, {pt} left public transport alone (counted pair by pair against the flat day, net).',
      newRidersCar:
        'New riders, in travellers: {n}; {car} left a car (counted pair by pair against the flat day, net).',
      newRidersPt:
        'New riders, in travellers: {n}; {pt} left public transport alone (counted pair by pair against the flat day, net).',
      newRidersOnly:
        'New riders, in travellers: {n} (counted pair by pair against the flat day, net).',
      noNewRiders: 'No new riders against the flat day.',
      stations:
        "Stations empty or full at the end of each {step} stayed between {lo} and {hi} of {s} all day ({lo0} to {hi0} at the flat {f}); never summed. The research counts none: in its model's flows no station goes below empty or above full.",
      stationsYours:
        "Stations empty or full at the end of each {step} stayed between {lo} and {hi} of {s} all day; never summed. The research counts none: in its model's flows no station goes below empty or above full.",
      totals: 'Over the day, of 100 travellers: {m} on bike + public transport ({f1} at {f}).',
      period: '{n} steps of {minutes} minutes, each priced on its own, added.',
    },
    t3: "The research compared its prices with a flat CHF 2 using its own model of how travellers choose; Play uses the demonstrator's simplified rule on both sides. The research's Geneva numbers are one period, {from}–{to}, on generated demand.",
    r4: 'Based on the PhD committee report of August 2025. To be reviewed against the latest research paper.',
    hal: 'Our summary of the HAL abstract, not a quotation: a later work of the research offers, at each origin station, a menu of destinations, delayed departures and prices, which a traveller may take or decline. Play does not show that model.',
    halLink: 'HAL abstract hal-05882920',
    real: {
      title: 'What real cities do',
      text: "Several bike-share systems reward riders who take a bike from a full station or bring one to an empty one: points or free minutes on top of a fixed price (Citi Bike Bike Angels in New York, BIXI in Montréal, Indego in Philadelphia, Vélib' in Paris). We found no city that sets a price for each trip by optimising over how travellers choose.",
      source: "operators' pages",
      date: '2026-12-14',
    },
    limits: {
      three: 'Three limits',
      some: 'Limits',
      aTitle: 'Rewards can be gamed.',
      aText:
        'In New York, riders moved bikes back and forth between nearby stations to collect points until the operator stopped it in 2024.',
      aSource: 'TechCrunch, 19 Sept 2024',
      aDate: '2026-12-14',
      bTitle: 'Not everyone pays less.',
      bText:
        'From some places, some travellers pay more for the bike than at {f}: see who pays more, above.',
    },
    ticket: {
      title: 'Your ticket, beside what the day gave',
      you: 'You',
      day: 'The day',
      decision: '{id} {name}',
      option: '{option}: {r} of 100, {till}',
      optionSame: '{option}: the same day as yours ({r} of 100)',
      optionMissing: '{option}: no stored result',
      yours: '(yours: {r}, {till})',
      separator: ' · ',
      pick: '{time} pick',
      pickYou: '{trip}: bike {q} (flat: {f}); in all {total} (flat: {flatTotal})',
      pickDay:
        '{n} simulated travellers of this pair; public transport alone {pt}, {t2} min; car {c}, {t3} min',
      p1: 'P-1 riders of 100',
      p1Day: '{m} ({f1} at the flat {f})',
      p2: 'P-2 moved riders most',
      p2Day: '{dStar}: from {x1} to {x2} of 100',
      p2DayTie: '{dStar}, by as much',
      p2DayNone: 'no decision moved riders',
      p3: 'P-3 who pays more',
      p3Day: '{tone}: {more} more, {less} less, from {k} places',
      p3Same: 'the same',
      p3Other: 'something else',
      p3NotAsked: 'not asked: not separable by place on this day',
      noResult: 'no stored result',
      prices: 'Prices:',
      totals: 'Totals:',
      carCost: 'Car cost:',
      riders: 'Riders, stations, results:',
    },
    poll: {
      question: 'If you ran the bikes, what would one more rider be worth to you?',
      answer:
        'There is no right answer. The model weighs riders against profit at the worth you give it: that changes which trips are won and shown, not the price of a trip that is won.',
    },
    take: {
      more: 'Here, prices set trip by trip by a model that expects how travellers choose put more travellers on bike + public transport than a flat {f}: {m} of 100 against {f1}.',
      same: 'Here, prices set trip by trip by a model that expects how travellers choose put {m} of 100 travellers on bike + public transport, the same count of 100 as a flat {f}.',
      fewer:
        'Here, prices set trip by trip by a model that expects how travellers choose put fewer travellers on bike + public transport than a flat {f}: {m} of 100 against {f1}.',
    },
    takeResearch:
      'In the research, on its own network and with its own model of how travellers choose, prices set trip by trip put more travellers on bike + public transport than a flat CHF 2.',
    takePages: '22–23',
    playAgain: 'Play again',
    home: 'Home',
    integrated: 'Play again with an integrated ticket',
    deeper: {
      summary: 'Go deeper',
      summaryNote: '(Summary, not a quotation.)',
      modelPage: '28',
      model: 'The model of one step of {m} minutes',
      modelText:
        '(SUM project, delivered 2026-12-15): for one step of {m} minutes, each pair of hubs is offered a menu of bike + public transport trips at prices set trip by trip; travellers choose among the menu, public transport alone and the car.',
      defaults:
        "Worth of a rider CHF 8, up to 10 trips shown, lowest price CHF 0.60 and balance reward 0.5 are the package's values.",
      values: 'Fare {fare}, car cost, ride cost {cost}:',
      valuesIntegrated:
        'Fare {fare}, integrated fare of a bike + public transport trip {integrated}, car cost, ride cost {cost}:',
      chained: 'This is a rule of the demonstrator; the model is unchanged.',
      ruleTitle: 'The rule on both sides.',
      rule: "Every count in Play, your day and the flat day alike, uses the demonstrator's simplified rule {rule}, not the researcher's choice model. The research made its comparison with a flat CHF 2 with its own choice model.",
      ruleUnknown: 'the simulation',
      codeTitle: "The whys, read in the model's code",
      codeNote: "(each removed, not reworded, if the model's author says it is wrong):",
      code: {
        c1: 'p_off.py (p_needed); solver.py:365-374, :440-557',
        c2: "solver.py:440-557 (lower level); p_off.py (cap). Prices set without the travellers' choices, as in the research, are not in the package; the package caps each price just above its tipping price.",
        c3: 'solver.py:373; p_off.py (max(P_bar, p_needed))',
        c4: 'solver.py:655-667. The weights of the research runs are not known.',
        c6: 'solver.py:655-667; instance/delta.py',
      },
      ledgerTitle: 'Fidelity ledger:',
      ledger:
        "25 rows, pending with the model's author: each step priced alone; bikes at the start of each step; the simplified rule; empty/full thresholds; the flat day simulated; trips carrying nobody left out; no \"not travelling\"; no trucks; demand levels set in the Lab; the research's choice model from Germany; random demand; the research's one {from}–{to} period; profit computed by the demonstrator; empty or full is Play's count; the report predates the delivered model; the lowest price defaults; the worth of a rider in francs; trips shown; the reward's size; the stations carried from one step to the next; readings of the code; the tipping price; left a car / left public transport counted net; day totals.",
      lab: 'Open the Lab (English) →',
    },
  },
  // S-1 Home (story p4-1). The Play card's sentence is `claim.home`, its chip `top.sample`, the
  // language group's label `top.language`. The Lab card stays English, in code (BR-13).
  home: {
    header: {
      title: 'Dynamic pricing',
      tryIt: 'Try it',
    },
    hero: {
      label: 'Understand it',
      eyebrow: 'For cities and public transport operators',
      // The title and the three points state what the research aims at and tests, never a
      // result: no result confirms them yet (lead's decision, 2026-12-28).
      title:
        'Bike prices per trip: research on bringing more travellers to bike and public transport.',
      lead: 'A research model from the SUM project offers each trip a bike + public transport price, according to what the operator wants most. Travellers take it or leave it. Their choices decide how many take the bike with public transport.',
      points: [
        {
          title: 'The problem',
          text: 'For each trip, a traveller compares the time and the price of each option, and may take the car. A flat bike price is the same on every trip.',
        },
        {
          title: 'The idea',
          text: "You say what matters: more riders, the operator's profit, bikes where they are needed. The model sets a price for each trip, expecting how travellers will choose. Nobody is forced: travellers still choose.",
        },
        {
          title: 'A familiar lever, a different goal',
          text: 'Plane tickets move with demand to fill the plane. Here the price is set trip by trip, and the research tests whether that brings more travellers to bike and public transport.',
        },
      ],
      // Cited as Play cites it, through `source.report`: § 1.1 "Thesis Motivation and Goals" is
      // on the report's printed page 3.
      source: {
        note: 'Aims and questions of the research, not measured results.',
        page: '3',
      },
    },
    try: {
      title: 'Try it',
      section: 'Two ways in. Choose by what you want to do.',
    },
    play: {
      who: 'About 10 minutes · for everyone',
      title: "Play: run the city's shared bikes for a day",
      button: 'Play →',
    },
    limits: {
      before: 'A research model by ',
      after: ', Inria INOCS, {run} on one zone of Geneva with simulated demand.',
      run: 'run',
      runUnmodified: 'run unmodified',
      placeholder: "The author's name is not supplied yet",
    },
    visual: {
      error: "The result could not be loaded: the demonstrator's API did not answer.",
      legend:
        "Each line: a trip between two hubs by public transport + shared bike, the only trips the pricing model prices. Colour: mean bike price, low to high · width: bike rides. Computed from the model's flows.",
    },
    footer: {
      statement: 'Funded by the European Union under Horizon Europe, project SUM.',
      markAlt: 'Co-funded by the European Union (placeholder)',
      sourceBefore: 'Pricing model: ',
      sourceAfter: ', Inria INOCS.',
      runUnmodified: 'Run unmodified.',
      placeholder: "The author's name is not supplied yet",
    },
  },
  // The fixed claims that read no value (ARCHITECTURE.md § 12), in one block.
  claim: {
    public:
      'Each trip has a price above which its traveller takes the tram or the car. The operator decides what a rider is worth and how low a price may go; the model then prices each trip under that limit, so travellers on the same hour pay different prices, and more of them took a bike with public transport than at a flat CHF 2.',
    home: "See the city today, take the operator's decisions, watch the day, compare.",
  },
};

export type PlayText = typeof en;
