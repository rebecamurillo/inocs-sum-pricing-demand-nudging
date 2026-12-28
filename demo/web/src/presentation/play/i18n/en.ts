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
    '1': {
      name: 'The city today',
      time: '1:00',
      rhythm: 'Read → Try',
      heading: 'Step 1 · The city today',
    },
    '2': {
      name: 'Your decisions',
      time: '2:00',
      rhythm: 'Decide → Predict',
      heading: 'Your decisions, as the operator',
    },
    '3': { name: 'The day', time: '1:30', rhythm: 'Watch', heading: 'The day' },
    '4': {
      name: 'Compare',
      time: '2:00',
      rhythm: 'Predict → Compare',
      heading: 'Compare: your day against the other choices',
    },
    '5': {
      name: 'What it means',
      time: '3:00',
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
  },
  pill: {
    model: "Pricing model's result",
    simulation: 'SIMULATION · rule {rule}, provisional',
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
  ticket: {
    title: 'Your ticket:',
    p1: 'P-1',
    pick: 'Pick at 08:00',
    p2: 'P-2',
    none: '—',
  },
  footer: {
    statement: 'Co-funded by the European Union. SUM project.',
    markAlt: 'Co-funded by the European Union (placeholder)',
    data: 'Simulated data for {city} · no figure here is measured',
  },
  map: {
    label: 'Map of the Play city, {city}',
  },
  // The fixed claims that read no value (ARCHITECTURE.md § 12), in one block.
  claim: {
    public:
      'Each trip has a price above which its traveller takes the tram or the car. The operator decides what a rider is worth and how low a price may go; the model then prices each trip under that limit, so travellers on the same hour pay different prices, and more of them took a bike with public transport than at a flat CHF 2.',
    home: "See the city today, take the operator's decisions, watch the day, compare.",
  },
};

export type PlayText = typeof en;
