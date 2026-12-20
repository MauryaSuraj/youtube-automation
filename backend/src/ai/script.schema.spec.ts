import { GeneratedScriptSchema, scriptQualityWarnings, validateScriptLanguage } from './script.schema';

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

  it('rejects repetitive Krishna-Sudama narration and non-sequential scenes', () => {
    const narration = 'कृष्ण और सुदामा बचपन के सच्चे मित्र थे और एक साथ पढ़ते थे।';
    const scene = { sceneNumber: 1, sceneTitle: 'मित्रता', durationSeconds: 30, narration, visualDescription: 'दो मित्र साथ में आश्रम में पढ़ रहे हैं।' };
    const result = GeneratedScriptSchema.safeParse({
      title: 'कृष्ण सुदामा की मित्रता',
      language: 'hi',
      summary: 'यह कृष्ण और सुदामा की गहरी मित्रता की कहानी है।',
      scenes: [scene, { ...scene, sceneNumber: 3 }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toEqual(expect.arrayContaining([
        'Scene numbers must start at 1 and be sequential',
        'Narration duplicates scene 1',
      ]));
    }
  });

  it('flags similar narration and checks the actual Hindi writing', () => {
    const scene = { sceneNumber: 1, sceneTitle: 'मित्रता', durationSeconds: 30, narration: 'कृष्ण और सुदामा बचपन के सच्चे मित्र थे और एक साथ पढ़ते थे।', visualDescription: 'दो मित्र साथ में आश्रम में पढ़ रहे हैं।' };
    const script = GeneratedScriptSchema.parse({
      title: 'कृष्ण सुदामा की मित्रता', language: 'hi',
      summary: 'यह कृष्ण और सुदामा की गहरी मित्रता की कहानी है।',
      scenes: [scene, { ...scene, sceneNumber: 2, narration: `${scene.narration} दोनों बहुत खुश थे।` }],
    });
    expect(scriptQualityWarnings(script)).toHaveLength(1);
    expect(() => validateScriptLanguage(script, 'hi-IN')).not.toThrow();
    expect(() => validateScriptLanguage({ ...script, language: 'en' }, 'hi')).toThrow('language');
    expect(() => validateScriptLanguage({ ...script, scenes: script.scenes.map((item) => ({ ...item, narration: 'This is English narration for a scene.' })) }, 'hi')).toThrow('Devanagari');
  });
});
