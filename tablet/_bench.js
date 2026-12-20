function bench(n, iters) {
  const A = new Float32Array(n*n), B = new Float32Array(n*n), C = new Float32Array(n*n);
  for (let i = 0; i < n*n; i++) { A[i] = (i % 97) / 97; B[i] = (i % 89) / 89; }
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < n; i++) {
      const off = i * n;
      for (let k = 0; k < n; k++) {
        const a = A[off + k];
        const boff = k * n;
        for (let j = 0; j < n; j++) C[off + j] += a * B[boff + j];
      }
    }
  }
  const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const dt = (t1 - t0) / 1000;
  return { seconds: dt, gflops: (2 * n * n * n * iters) / dt / 1e9 };
}
const r = bench(180, 4);
console.log(JSON.stringify(r));
