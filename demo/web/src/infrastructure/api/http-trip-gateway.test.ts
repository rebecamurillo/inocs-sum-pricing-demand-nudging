import { describe, expect, it, vi } from 'vitest';
import { ApiProblemError } from '../../application/errors';
import { HttpTripGateway } from './http-trip-gateway';

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

const number = (value: number) => ({ value, unit: 'chf', source: 'derived', group: 'headline' });

describe('HttpTripGateway', () => {
  it('asks for the names of an instance version and maps the lines', async () => {
    const fetchImpl = answering(200, {
      items: [{ name: 'Plainpalais', kind: 'stop', hub_id: 'H4', lat: 46.2, lon: 6.14 }],
    });

    const lines = await new HttpTripGateway(fetchImpl).placeNames('geneva-3km.v1', 'plain pal');

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/place-names?instance_version=geneva-3km.v1&q=plain+pal',
    );
    expect(lines).toEqual([
      { name: 'Plainpalais', kind: 'stop', hubId: 'H4', lat: 46.2, lon: 6.14 },
    ]);
  });

  it('asks for a quote with the points as lat,lon and maps points and options', async () => {
    const fetchImpl = answering(200, {
      status: 'priced',
      from_point: {
        status: 'matched',
        hub_id: 'H4',
        hub_name: 'Plainpalais',
        nearest_hub_id: null,
        nearest_stop_name: 'Plainpalais',
        distance_from_outline_m: null,
        distance_to_hub_centre_m: null,
      },
      to_point: {
        status: 'no_hub_here',
        hub_id: null,
        hub_name: null,
        nearest_hub_id: 'H7',
        nearest_stop_name: null,
        distance_from_outline_m: number(412),
        distance_to_hub_centre_m: null,
      },
      origin_hub: { hub_id: 'H4', hub_name: 'Plainpalais' },
      destination_hub: { hub_id: 'H18', hub_name: 'Eaux-Vives' },
      min_trip_distance_m: number(500),
      no_car_option: false,
      options: [
        {
          mode: 'car',
          most_taken: true,
          price: number(4.5),
          arc_id: 'c1',
          bike_legs: number(0),
          bike_price: null,
          pt_fare: null,
          car_cost: number(3.4),
          car_parking_fee: number(1.1),
          duration_s: number(600),
          transfers: number(0),
          flow: null,
          legs: [],
        },
        {
          mode: 'pt_bike',
          most_taken: false,
          price: number(3.8),
          arc_id: 'b1',
          bike_legs: number(1),
          bike_price: number(1.8),
          pt_fare: number(2),
          car_cost: null,
          car_parking_fee: null,
          duration_s: number(1260),
          transfers: number(1),
          flow: number(12),
          legs: [
            {
              mode: 'TRAM',
              line: '12',
              from_name: 'Plainpalais',
              to_name: 'Rive',
              duration_s: number(600),
            },
          ],
        },
      ],
    });

    const quote = await new HttpTripGateway(fetchImpl).quote(
      'geneva-3km.v1.B',
      'mon-08',
      { lat: 46.2, lon: 6.14 },
      { lat: 46.21, lon: 6.15 },
    );

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/trip-quotes?pricing_version=geneva-3km.v1.B&period=mon-08&from=46.2,6.14&to=46.21,6.15',
    );
    expect(quote.status).toBe('priced');
    expect(quote.fromPoint).toMatchObject({ status: 'matched', hubId: 'H4' });
    expect(quote.toPoint).toMatchObject({ nearestHubId: 'H7', distanceFromOutlineM: 412 });
    expect(quote.originHub).toEqual({ hubId: 'H4', hubName: 'Plainpalais' });
    expect(quote.destinationHub).toEqual({ hubId: 'H18', hubName: 'Eaux-Vives' });
    expect(quote.minTripDistanceM).toBe(500);
    expect(quote.noCarOption).toBe(false);
    expect(quote.options).toEqual([
      {
        mode: 'car',
        mostTaken: true,
        price: 4.5,
        arcId: 'c1',
        durationS: 600,
        transfers: 0,
        bikeLegs: 0,
        bikePrice: null,
        ptFare: null,
        carCost: 3.4,
        carParkingFee: 1.1,
        flow: null,
        legs: [],
      },
      {
        mode: 'pt_bike',
        mostTaken: false,
        price: 3.8,
        arcId: 'b1',
        durationS: 1260,
        transfers: 1,
        bikeLegs: 1,
        bikePrice: 1.8,
        ptFare: 2,
        carCost: null,
        carParkingFee: null,
        flow: 12,
        legs: [
          { mode: 'TRAM', line: '12', fromPlace: 'Plainpalais', toPlace: 'Rive', durationS: 600 },
        ],
      },
    ]);
  });

  it('leaves out the period and a missing point', async () => {
    const fetchImpl = answering(200, {
      status: 'one_point',
      from_point: null,
      to_point: null,
      origin_hub: null,
      destination_hub: null,
      min_trip_distance_m: null,
      no_car_option: null,
      options: [],
    });

    await new HttpTripGateway(fetchImpl).quote('v.A', null, null, { lat: 1, lon: 2 });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/trip-quotes?pricing_version=v.A&to=1,2');
  });

  it('raises the API problem on a 404 or a 422, and an unreachable API', async () => {
    const problem = { code: 'no_result', title: 'No result', detail: 'The version has no result.' };
    await expect(
      new HttpTripGateway(answering(404, problem)).quote('v.A', null, { lat: 1, lon: 2 }, null),
    ).rejects.toMatchObject({ code: 'no_result' });
    await expect(
      new HttpTripGateway(answering(422, { nothing: true })).placeNames('v', 'ab'),
    ).rejects.toMatchObject({ code: 'unexpected_response' });
    const down = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')));
    await expect(new HttpTripGateway(down).placeNames('v', 'ab')).rejects.toBeInstanceOf(
      ApiProblemError,
    );
  });

  it('asks for the route options of a pair and maps legs and geometry', async () => {
    const fetchImpl = answering(200, {
      bus_shapes: false,
      items: [
        {
          arc_id: 'b1',
          mode: 'pt_bike',
          bike_legs: number(1),
          duration_s: number(900),
          transfers: number(0),
          legs: [
            {
              mode: 'TRAM',
              line: '12',
              from_name: 'Bel-Air',
              to_name: 'Rive',
              duration_s: number(600),
              line_kind: 'straight_line',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [6.14, 46.2],
                  [6.15, 46.21],
                ],
              },
            },
            {
              mode: 'WALK',
              line: null,
              from_name: null,
              to_name: null,
              duration_s: number(60),
              line_kind: 'street_path',
              geometry: null,
            },
          ],
        },
      ],
    });

    const list = await new HttpTripGateway(fetchImpl).routeOptions(
      'geneva-3km.v1.B',
      'mon-08',
      'H4',
      'H1',
    );

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/route-options?pricing_version=geneva-3km.v1.B&origin_hub=H4&destination_hub=H1&period=mon-08',
    );
    expect(list).toEqual({
      busShapes: false,
      items: [
        {
          arcId: 'b1',
          mode: 'pt_bike',
          legs: [
            {
              mode: 'TRAM',
              line: '12',
              fromPlace: 'Bel-Air',
              toPlace: 'Rive',
              durationS: 600,
              lineKind: 'straight_line',
              coordinates: [
                [6.14, 46.2],
                [6.15, 46.21],
              ],
            },
            {
              mode: 'WALK',
              line: null,
              fromPlace: null,
              toPlace: null,
              durationS: 60,
              lineKind: 'street_path',
              coordinates: null,
            },
          ],
        },
      ],
    });
  });

  it('leaves the period out when none is given and reads a 404 problem', async () => {
    const fetchImpl = answering(404, {
      code: 'hub_pair_not_found',
      title: 'Hub pair not found',
      detail: 'No such pair.',
    });
    const gateway = new HttpTripGateway(fetchImpl);
    await expect(gateway.routeOptions('v1.A', null, 'H4', 'H1')).rejects.toBeInstanceOf(
      ApiProblemError,
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/route-options?pricing_version=v1.A&origin_hub=H4&destination_hub=H1',
    );
  });

  it('asks for the day row of a trip with the points as lat,lon and maps every slot', async () => {
    const fetchImpl = answering(200, {
      date: '2025-03-11',
      status: 'hub_pair',
      from_point: null,
      to_point: null,
      origin_hub: { hub_id: 'H4', hub_name: 'Plainpalais' },
      destination_hub: { hub_id: 'H18', hub_name: 'Eaux-Vives' },
      min_trip_distance_m: null,
      slots: [
        { slot: '0600', is_last: false, state: 'priced', price: number(2.7), cheapest: true },
        { slot: '0700', is_last: false, state: 'no_bike_option', price: null, cheapest: false },
        { slot: '0800', is_last: true, state: 'not_priced', price: null, cheapest: false },
      ],
    });

    const day = await new HttpTripGateway(fetchImpl).quoteDay(
      'geneva-3km.v1.C',
      { lat: 46.2, lon: 6.14 },
      { lat: 46.21, lon: 6.15 },
    );

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/trip-quotes/day?pricing_version=geneva-3km.v1.C&from=46.2,6.14&to=46.21,6.15',
    );
    expect(day).toEqual({
      status: 'hub_pair',
      date: '2025-03-11',
      fromPoint: null,
      toPoint: null,
      originHub: { hubId: 'H4', hubName: 'Plainpalais' },
      destinationHub: { hubId: 'H18', hubName: 'Eaux-Vives' },
      minTripDistanceM: null,
      slots: [
        { slot: '0600', isLast: false, state: 'priced', price: 2.7, cheapest: true },
        { slot: '0700', isLast: false, state: 'no_bike_option', price: null, cheapest: false },
        { slot: '0800', isLast: true, state: 'not_priced', price: null, cheapest: false },
      ],
    });
  });

  it('leaves a missing point out of the day row and reads its problem', async () => {
    const fetchImpl = answering(404, {
      code: 'no_result',
      title: 'No result',
      detail: 'The version has no priced slot.',
    });

    await expect(
      new HttpTripGateway(fetchImpl).quoteDay('v.A', { lat: 1, lon: 2 }, null),
    ).rejects.toMatchObject({ code: 'no_result' });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/trip-quotes/day?pricing_version=v.A&from=1,2',
    );
  });
});
