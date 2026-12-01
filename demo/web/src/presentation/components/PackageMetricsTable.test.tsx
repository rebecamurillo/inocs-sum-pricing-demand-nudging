import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { samplePackageMetrics } from '../../application/ports/fake-pricing-gateway';
import { PackageMetricsTable } from './PackageMetricsTable';

describe('PackageMetricsTable', () => {
  it("shows each metric under the package's name with its value and its meaning", () => {
    render(<PackageMetricsTable metrics={samplePackageMetrics()} />);

    const table = screen.getByRole('table', { name: "Metrics of the researchers' notebook" });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(28);
    const revenue = within(table).getByRole('rowheader', { name: 'Revenue' }).closest('tr');
    expect(revenue?.textContent).toBe('Revenue94 631.28Riders × ride minutes × price');
  });

  it('says that its money counts the minutes of the ride and so differs from the page', () => {
    render(<PackageMetricsTable metrics={samplePackageMetrics()} />);

    expect(screen.getByText(/multiply the price by the minutes of the ride/)).toBeTruthy();
  });

  it('says what every metric is, and that the transfers are minutes', () => {
    render(<PackageMetricsTable metrics={samplePackageMetrics()} />);

    const meanings = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.lastElementChild);
    expect(meanings.filter((cell) => cell?.textContent === '')).toEqual([]);
    const transfers = screen.getAllByRole('rowheader', { name: /Transfers/ });
    expect(transfers).toHaveLength(2);
    for (const row of transfers) {
      expect(row.parentElement?.lastElementChild?.textContent).toMatch(/^Minutes/);
    }
  });

  it('shows nothing when no summary is stored', () => {
    const { container } = render(<PackageMetricsTable metrics={[]} />);

    expect(container.textContent).toBe('');
  });
});
