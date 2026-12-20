import { beforeEach, jest } from 'bun:test';

// Like Jest's `clearMocks`: forget the calls of every mock before each test
beforeEach(() => {
  jest.clearAllMocks();
});
