import { act, render, screen } from '@testing-library/react';
import { CallTimer, formatCallDuration } from '../call-timer';

describe('formatCallDuration', () => {
  it('formats minutes and seconds, then hours', () => {
    expect(formatCallDuration(0)).toBe('0:00');
    expect(formatCallDuration(65_000)).toBe('1:05');
    expect(formatCallDuration(3_600_000 + 2 * 60_000 + 9_000)).toBe('1:02:09');
  });

  it('clamps clock skew (a start time in the future) to zero', () => {
    expect(formatCallDuration(-5_000)).toBe('0:00');
  });
});

describe('CallTimer', () => {
  afterEach(() => jest.useRealTimers());

  it('ticks every second from the start time', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-26T10:00:30Z'));
    render(<CallTimer startedAt="2026-11-26T10:00:00Z" />);
    expect(screen.getByText('0:30')).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('0:32')).toBeInTheDocument();
  });

  it('renders nothing without a start time', () => {
    const { container } = render(<CallTimer startedAt={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
