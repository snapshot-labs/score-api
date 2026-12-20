import { describe, expect, it, jest, mock } from 'bun:test';
import getStrategies from '../../src/helpers/strategies';
import { clone } from '../../src/utils';

mock.module('../../src/strategies', () => ({
  default: {
    strategies: {
      gno: {
        author: 'nginnever',
        version: '0.1.1',
        examples: null,
        schema: null,
        about: ''
      }
    }
  }
}));
mock.module('../../src/utils', () => ({
  clone: jest.fn(obj => obj)
}));

describe('getStrategies function', () => {
  it('should clone and transform the snapshot strategies if cache is empty', async () => {
    (clone as jest.Mock).mockImplementationOnce(obj => obj);

    const strategies = await getStrategies();

    expect(clone).toHaveBeenCalled();

    expect(strategies).toEqual({
      gno: {
        key: 'gno',
        author: 'nginnever',
        version: '0.1.1',
        examples: null,
        schema: null,
        about: ''
      }
    });
  });

  it('should return strategies from cache if available', async () => {
    await getStrategies();

    const spy = jest.spyOn(Object, 'fromEntries');

    await getStrategies();

    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
  });
});
