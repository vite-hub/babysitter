// libuv's pool has 4 threads, shared by every async `fs` call and every DNS lookup. A new GitHub
// connection looks its host up on that pool, so four slow disk operations delay it past undici's
// 10 s connect timeout. libuv reads this once, when the pool first runs, which is after this module
// evaluates (nothing in the bundle uses the pool while it loads). An operator's own value wins.
export const ioThreads = (process.env.UV_THREADPOOL_SIZE ??= '32')
