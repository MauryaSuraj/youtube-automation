import { prepareVideoWorkflow } from './video-workflow';
describe('local video workflow contract', () => {
  const graph = { '1': { class_type: 'ExampleNode', inputs: { text: '{{prompt}}', seed: '{{seed}}',
    image: '{{image}}', length: '{{frames}}', width: '{{width}}', fps: '{{fps}}' } } };
  const request = { prompt: 'A bird flies', durationSeconds: 3, seed: 8, imageFilename: 'ref.png' };
  it('binds typed values without mutating the graph', () => {
    const result = prepareVideoWorkflow(graph, request, {});
    expect(result.graph['1'].inputs).toEqual({ text: 'A bird flies', seed: 8, image: 'ref.png', length: 49, width: 384, fps: 16 });
    expect(graph['1'].inputs.seed).toBe('{{seed}}');
    expect(result.settings.referenceConditioning).toBe(true);
  });
  it('requires references and fails closed on unsupported graphs', () => {
    expect(() => prepareVideoWorkflow(graph, { ...request, imageFilename: undefined }, {})).toThrow('reference image');
    expect(() => prepareVideoWorkflow({}, request, {})).toThrow('requires prompt');
    expect(() => prepareVideoWorkflow(graph, request, { COMFYUI_VIDEO_WIDTH: '999' })).toThrow('Invalid video');
  });
});
