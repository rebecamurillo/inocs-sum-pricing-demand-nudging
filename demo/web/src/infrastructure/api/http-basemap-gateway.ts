import type { BasemapGateway } from '../../application/ports/basemap-gateway';
import { sitePath } from '../../domain/site';

export class HttpBasemapGateway implements BasemapGateway {
  private readonly fetchImpl: typeof fetch;
  private readonly base: string;

  constructor(fetchImpl: typeof fetch, base = '/') {
    this.fetchImpl = fetchImpl;
    this.base = base;
  }

  url(datasetId: string): string {
    return sitePath(this.base, `/basemap/${datasetId}.pmtiles`);
  }

  async exists(datasetId: string): Promise<boolean> {
    try {
      const response = await this.fetchImpl(this.url(datasetId), { method: 'HEAD' });
      return response.status === 200;
    } catch {
      return false;
    }
  }
}
