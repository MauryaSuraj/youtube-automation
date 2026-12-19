import { GeneratedScriptSchema } from './script.schema';

describe('GeneratedScriptSchema', () => {
  it('accepts a valid Hindi script with scenes', () => {
    const result = GeneratedScriptSchema.safeParse({
      title: 'एक बहादुर लकड़हारा',
      language: 'hi',
      summary: 'एक छोटा बच्चा जंगल में मित्रता और साहस के बारे में सीखता है।',
      scenes: [{
        sceneNumber: 1,
        sceneTitle: 'जंगल की शुरुआत',
        durationSeconds: 60,
        narration: 'बहुत समय पहले एक छोटा लकड़हारा जंगल में रहता था।',
        visualDescription: 'एक हरा जंगल और बच्चे जैसा चित्रण।',
      }],
      closingCallToAction: 'इस कहानी को मित्रों के साथ साझा करें।',
    });

    expect(result.success).toBe(true);
  });

  it('rejects scenes missing narration', () => {
    const result = GeneratedScriptSchema.safeParse({
      title: 'अमान्य पटकथा',
      language: 'hi',
      summary: 'यह एक पर्याप्त लंबा सारांश है जिसमें कहानी का विवरण मौजूद है।',
      scenes: [{
        sceneNumber: 1,
        sceneTitle: 'अमान्य दृश्य',
        durationSeconds: 60,
        visualDescription: 'एक दृश्य विवरण है।',
      }],
    });

    expect(result.success).toBe(false);
  });
});
