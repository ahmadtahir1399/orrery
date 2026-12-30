import { buildAllowedTransitionLookup } from '../use-allowed-transitions';

describe('buildAllowedTransitionLookup', () => {
  it('offers every move until the allowed edges have loaded', () => {
    const lookup = buildAllowedTransitionLookup(undefined);
    expect(lookup.ready).toBe(false);
    expect(lookup.isAllowed('todo', 'done')).toBe(true);
  });

  it('allows only listed edges once loaded', () => {
    const lookup = buildAllowedTransitionLookup([
      { id: 't1', fromStatusId: 'todo', toStatusId: 'doing' },
      { id: 't2', fromStatusId: 'doing', toStatusId: 'done' },
    ]);
    expect(lookup.ready).toBe(true);
    expect(lookup.isAllowed('todo', 'doing')).toBe(true);
    expect(lookup.isAllowed('todo', 'done')).toBe(false);
    expect(lookup.isAllowed('done', 'todo')).toBe(false);
  });

  it('always allows staying put and placing an issue without a status', () => {
    const lookup = buildAllowedTransitionLookup([]);
    expect(lookup.isAllowed('todo', 'todo')).toBe(true);
    expect(lookup.isAllowed(null, 'todo')).toBe(true);
    expect(lookup.isAllowed('todo', 'doing')).toBe(false);
  });
});
