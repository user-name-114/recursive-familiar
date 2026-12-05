export interface Loop {
  readonly running: boolean;
  start(): void;
  stop(): void;
}

/**
 * RAF + 固定步长 update。
 * update 收到的是固定 dt（默认 1/120 s），渲染每帧一次；
 * 单帧最多补 maxSubSteps 步，避免切后台回来后一次算爆。
 */
export function createLoop(
  update: (dt: number) => void,
  render: (frameDt: number) => void,
  fixedStep = 1 / 120,
  maxSubSteps = 8,
): Loop {
  let running = false;
  let raf = 0;
  let last = 0;
  let acc = 0;

  const tick = (now: number): void => {
    if (!running) return;
    raf = requestAnimationFrame(tick);

    const frameDt = Math.min((now - last) / 1000, 0.1);
    last = now;
    acc += frameDt;

    let steps = 0;
    while (acc >= fixedStep && steps < maxSubSteps) {
      update(fixedStep);
      acc -= fixedStep;
      steps++;
    }
    if (steps === maxSubSteps) acc = 0;

    render(frameDt);
  };

  return {
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      last = performance.now();
      acc = 0;
      raf = requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}
