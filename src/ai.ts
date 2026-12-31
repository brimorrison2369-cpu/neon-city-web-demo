// NPC 本地行为树（无大模型/无付费 API）：选择器/序列/条件/动作节点。
// 行人优先级：躲车 > 过街等灯 > 避让 > 反应气泡 > 巡逻/闲逛
// 交通车优先级：红灯停 > 跟车 > 避让 > 巡航

export type BtStatus = 'success' | 'failure' | 'running';

export abstract class BtNode<C> {
  constructor(public name: string) {}
  abstract tick(ctx: C, dt: number): BtStatus;
}

/** 选择器：依次尝试子节点，第一个成功/运行中的胜出（优先级从高到低）。 */
export class Selector<C> extends BtNode<C> {
  constructor(name: string, private children: Array<BtNode<C>>) { super(name); }
  tick(ctx: C, dt: number): BtStatus {
    for (const child of this.children) {
      const s = child.tick(ctx, dt);
      if (s !== 'failure') return s;
    }
    return 'failure';
  }
}

/** 序列：子节点全部成功才成功，任一失败即失败（条件门 + 动作）。 */
export class Sequence<C> extends BtNode<C> {
  constructor(name: string, private children: Array<BtNode<C>>) { super(name); }
  tick(ctx: C, dt: number): BtStatus {
    for (const child of this.children) {
      const s = child.tick(ctx, dt);
      if (s !== 'success') return s;
    }
    return 'success';
  }
}

/** 条件节点：谓词为真 success，否则 failure。 */
export class Condition<C> extends BtNode<C> {
  constructor(name: string, private pred: (ctx: C) => boolean) { super(name); }
  tick(ctx: C): BtStatus { return this.pred(ctx) ? 'success' : 'failure'; }
}

/** 动作节点：执行行为，返回 success/failure/running。 */
export class Action<C> extends BtNode<C> {
  constructor(name: string, private fn: (ctx: C, dt: number) => BtStatus) { super(name); }
  tick(ctx: C, dt: number): BtStatus { return this.fn(ctx, dt); }
}

/** 打印行为树结构（调试/报告用）。 */
export function describeTree<C>(node: BtNode<C>, indent = ''): string {
  const kids = (node as unknown as { children?: Array<BtNode<C>> }).children;
  let out = `${indent}${node.constructor.name}(${node.name})`;
  if (kids) for (const k of kids) out += `\n${describeTree(k, indent + '  ')}`;
  return out;
}
