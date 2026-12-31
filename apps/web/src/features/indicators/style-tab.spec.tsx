import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { IndicatorDefinition } from '@aitrader/contracts';
import { StyleTab } from './style-tab';
import { defaultStyle, type IndicatorStyle } from './style';

const macd: IndicatorDefinition = {
  ref: 'builtin:macd@1', id: 'macd', version: 1, name: 'MACD', shortName: 'MACD', overlay: false, inputs: [], levels: [],
  plots: [{ id: 'histogram', title: 'Histogram', kind: 'histogram', color: 'teal', lineWidth: 1, colorBy: 'signAndSlope' },
    { id: 'macd', title: 'MACD', kind: 'line', color: 'blue', lineWidth: 1 }],
};

// FR-IN-10: as on TradingView, the MACD histogram has four colours to pick, not one.
describe('StyleTab histogram tones', () => {
  it('shows Above Grow, Above Fall, Below Grow and Below Fall pickers instead of one colour, and saves the one changed', () => {
    const onChange = vi.fn<(style: IndicatorStyle) => void>();
    render(<StyleTab definition={macd} style={defaultStyle(macd)} chained={false} onChange={onChange} />);
    expect(screen.queryByRole('combobox', { name: 'Histogram colour' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'MACD colour' })).toBeTruthy();
    for (const [label, value] of [['Above Grow', '#26a69a'], ['Above Fall', '#b2dfdb'], ['Below Grow', '#ffcdd2'], ['Below Fall', '#ff5252']] as const) {
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByLabelText(`Histogram ${label} colour`)).toHaveProperty('value', value);
    }
    fireEvent.change(screen.getByLabelText('Histogram Below Fall colour'), { target: { value: '#000000' } });
    expect(onChange.mock.lastCall?.[0].plots.histogram?.tones).toEqual(['#26a69a', '#b2dfdb', '#ffcdd2', '#000000']);
  });
});
