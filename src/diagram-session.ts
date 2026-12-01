import { applyChanges, type DocumentPort, type LanguageSupport, type RenderBaseline, type TextTarget } from './domain';

/** Preparation can be asynchronous. Commit and its final revision check cannot. */
export class DiagramSession {
  constructor(private language: Pick<LanguageSupport, 'prepare'>) {}
  async prepare(baseline: RenderBaseline, target: TextTarget, value: string, source: string, document: DocumentPort) {
    const expectedText = document.read(), fence = document.locate(expectedText, baseline);
    const prepared = await this.language.prepare(baseline, target, fence.code, value, source);
    if (applyChanges(fence.code, prepared.changes) !== prepared.baseline.code) throw new Error('图表补丁与已验证源码不一致；草稿已保留');
    return { prepared, line: fence.line, commit: () => {
      if (document.read() !== expectedText) throw new Error('检查后源码又发生变化，请重试提交；草稿已保留');
      document.commit(expectedText, prepared);
    } };
  }
}
