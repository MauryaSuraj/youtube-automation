import { generateHorrorIdea, rankHorrorIdeas, HorrorCheckpoint, horrorQualityIssue } from './horror-ideas';
import { horrorFixture as idea, englishHorrorFixture } from './horror-ideas.fixture';
const resultFor=(candidate:ReturnType<typeof idea>)=>({text:JSON.stringify({ideas:[candidate]}),doneReason:'stop'});
const answer=(n:number)=>resultFor(idea(n));
const pass={text:'{"decision":"pass","issue":""}',doneReason:'stop'};
const invoke=(generate:jest.Mock,state:HorrorCheckpoint,review:jest.Mock=jest.fn().mockResolvedValue(pass))=>
  generateHorrorIdea({generate:r=>r.prompt.startsWith('Act as a strict native-language')?review(r):generate(r)},'local',state);
const checkpoint=(selected:HorrorCheckpoint['selected']=[]):HorrorCheckpoint=>({version:1,context:'No live YouTube evidence',language:'hi',selected});
describe('detailed horror research',()=>{
 it('generates fifteen distinct single concepts and ranks them only when complete',async()=>{
   const generate=jest.fn();for(let i=0;i<15;i++)generate.mockResolvedValueOnce(answer(i));
   const state=checkpoint();
   const review=jest.fn().mockResolvedValue(pass);
   for(let i=0;i<15;i++)state.selected.push(await invoke(generate,state,review));
   expect(review).toHaveBeenCalledTimes(15);
   const result=rankHorrorIdeas(state.selected);
   expect(generate).toHaveBeenCalledTimes(15);expect(result.ideas).toHaveLength(15);
   expect(generate.mock.calls[1][0].prompt).toContain(idea(0).title);
   expect(generate.mock.calls[0][0].formatSchema.properties.ideas.maxItems).toBe(1);
   expect(new Set(generate.mock.calls.map(([r])=>r.prompt.match(/Creative direction: ([^.]+)/)?.[1])).size).toBe(15);
   expect(result.ideas[0].description).toContain('Major twist:');
   expect(result.ideas[0].description).toContain('Foreshadowing:');
   expect(result.ideas[0].rationale).toContain('Top 5 pick');
   expect(result.ideas[5].rationale).not.toContain('Top 5 pick');
   expect(result.ideas[14].rationale).toContain('Rank 15 of 15');
   expect(()=>rankHorrorIdeas(state.selected.slice(0,9))).toThrow('All 15');
 });
 it('retries the same concept if the completed response was truncated',async()=>{
   const generate=jest.fn().mockResolvedValueOnce({text:'{"ideas":[',doneReason:'length'}).mockResolvedValueOnce(answer(9));
   const state=checkpoint(Array.from({length:9},(_,i)=>idea(i)));
   await expect(invoke(generate,state)).resolves.toMatchObject({title:idea(9).title});
   expect(generate).toHaveBeenCalledTimes(2);
   expect(generate.mock.calls[1][0].numPredict).toBeGreaterThan(generate.mock.calls[0][0].numPredict);
   expect(state.selected).toHaveLength(9);
 });
 it('repairs a title collision without another model call or changing the plot',async()=>{
   const state=checkpoint(Array.from({length:8},(_,i)=>idea(i)));
   const candidate={...idea(8),title:'  '+idea(0).title+'! '};
   const generate=jest.fn().mockResolvedValueOnce(resultFor(candidate));
   const result=await invoke(generate,state);
   expect(result).toEqual({...idea(8),title:idea(8).hook.replace(/[।.!]+$/u,'')});
   expect(generate).toHaveBeenCalledTimes(1);
   expect(state.selected).toEqual(Array.from({length:8},(_,i)=>idea(i)));
 });
 it('uses the mystery if the hook also collides with an existing title',async()=>{
   const candidate={...idea(1),title:idea(0).title};
   const state=checkpoint([idea(0),{...idea(2),title:candidate.hook}]);
   const generate=jest.fn().mockResolvedValueOnce(resultFor(candidate));
   const result=await invoke(generate,state);
   expect(result.title).toBe(candidate.mystery);
   expect(generate).toHaveBeenCalledTimes(1);
 });
 it('retries an actual repeated plot with a fresh creative lens and higher temperature',async()=>{
   const state=checkpoint([idea(0)]);
   const generate=jest.fn().mockResolvedValueOnce(answer(0))
     .mockResolvedValueOnce(resultFor({...idea(1),mystery:idea(0).mystery}))
     .mockResolvedValueOnce(resultFor({...idea(1),twist:idea(0).twist}))
     .mockResolvedValueOnce(answer(1));
   await expect(invoke(generate,state)).resolves.toEqual(idea(1));
   expect(generate).toHaveBeenCalledTimes(4);
   expect(generate.mock.calls[1][0].temperature).toBeGreaterThan(generate.mock.calls[0][0].temperature);
   expect(generate.mock.calls[1][0].prompt).toContain('Repeated or highly similar premise');
   expect(generate.mock.calls[2][0].prompt).toContain('Repeated or highly similar mystery');
   expect(generate.mock.calls[3][0].prompt).toContain('Repeated or highly similar twist');
   expect(new Set(generate.mock.calls.map(([r])=>r.prompt.match(/Creative direction: ([^.]+)/)?.[1])).size).toBe(4);
   expect(state.selected).toEqual([idea(0)]);
 });
 it('rejects very similar premises even if the title is different',async()=>{
   const candidate={...idea(1),premise:idea(0).premise.replace('चौकीदार','माली')};
   const generate=jest.fn().mockResolvedValue(resultFor(candidate));
   const state=checkpoint([idea(0)]);
   await expect(invoke(generate,state)).rejects.toThrow('Repeated or highly similar premise');
   expect(generate).toHaveBeenCalledTimes(4);
   expect(state.selected).toEqual([idea(0)]);
 });
 it('stops after bounded retries without publishing a renamed repeat',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const state=checkpoint([idea(0)]);
   await expect(invoke(generate,state)).rejects.toThrow('Concept 2 of 15');
   expect(generate).toHaveBeenCalledTimes(4);expect(state.selected).toHaveLength(1);
 });
 it('does not use title recovery to accept invalid language or incomplete concepts',async()=>{
   const state=checkpoint([idea(0)]);
   const candidate={...idea(1),title:idea(0).title,hook:'The mysterious letter arrived just before dawn.',premise:'A long English-only premise describes a strange letter and a postman who tries to investigate everything that happened the night before.',ending:'The story ends when the postman finally discovers the truth.'};
   const generate=jest.fn().mockResolvedValue(resultFor(candidate));
   await expect(invoke(generate,state)).rejects.toThrow('Hindi in Devanagari');
   expect(generate).toHaveBeenCalledTimes(2);
 });
 it('rejects structured JSON disguised as a prose field even when the outer JSON is valid',async()=>{
   const bad={...idea(0),premise:'{"protagonist":"अभिनेता मिश्रा","motivation":"बिलावली का प्रति खो गया बस, उसमें से क्यों अजीवन जीवों मिल रहे हैं?","mystery":"बस पर आते ही गलत श्रद्धा उड़ान शुरू हो जाती है।"}'};
   const generate=jest.fn().mockResolvedValue(resultFor(bad));const review=jest.fn().mockResolvedValue(pass);
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('embedded JSON');
   expect(generate).toHaveBeenCalledTimes(2);expect(review).not.toHaveBeenCalled();
 });
 it('rejects repeated sentences and five-word generation loops from the reported output',()=>{
   const copy='आप बस पर आते हुए श्रद्धा उड़ान में खो जाते हैं';
   expect(horrorQualityIssue({...idea(0),premise:(copy+' ').repeat(5)},'hi')).toContain('repetitive');
   expect(horrorQualityIssue({...idea(0),ending:(copy+'। ').repeat(2)},'hi')).toContain('repetitive');
 });
 it('rejects the same text reused as mystery, fear, twist or ending',()=>{
   const repeated='बस पर आते ही एक बच्चा अजीवन मेहंदी से जल रह गया, वह कितना नाकाम हो गया?';
   expect(horrorQualityIssue({...idea(0),mystery:repeated,fear:repeated,twist:repeated,ending:repeated},'hi')).toContain('repeat the same information');
 });
 it('rejects foreign-script contamination and mixed-script model artifacts',()=>{
   expect(horrorQualityIssue({...idea(0),premise:idea(0).premise+' 蚤'},'hi')).toContain('unexpected writing systems');
   expect(horrorQualityIssue({...idea(0),premise:idea(0).premise+' प्रोटAGONIST'},'hi')).toContain('mixed-script word');
 });
 it('revises the actual rejected concept from specific editorial feedback, then re-reviews it',async()=>{
   // Original fictional regression fixture inspired by the reported feedback,
   // not a reconstruction of the user's actual discarded draft.
   const initial={...englishHorrorFixture(),
     title:'The 4:17 Stop',hook:'At 4:17 the train doors open onto a platform that no map shows.',
     premise:'A commuter rushing home to his sick father boards the final train and notices that every station clock has stopped. He tries to contact the conductor but the carriage has no crew. Each stop erases another passenger from his phone contacts.',
     mystery:'Why does the same deserted platform appear every time the train stops?',
     fear:'He watches the passenger beside him disappear from the seat while the luggage remains.',
     foreshadowing:'His ticket carries an old stamp asking returning passengers to surrender their tickets.',
     twist:'The empty station collects the memories of those who keep their tickets after the final stop.',
     ending:'He steps onto the platform and wonders what will happen to him.',
     thumbnail:'An empty train doorway facing a platform clock frozen at 4:17.',
     whyWatch:'Viewers follow the missing passengers and the stamped tickets to discover what the train demands.',
     keywords:['train','mystery','horror'],
   };
   const revised={...initial,ending:'He surrenders his ticket before stepping off and returns home, but his father remembers every detail of his life except his name.'};
   const issue="The consequence of stepping off at 4:17 fails to resolve the central question of what happens after.";
   const generate=jest.fn().mockResolvedValueOnce(resultFor(initial)).mockResolvedValueOnce(resultFor(revised));
   const review=jest.fn().mockResolvedValueOnce({text:JSON.stringify({decision:'revise',issue}),doneReason:'stop'}).mockResolvedValueOnce(pass);
   const state={...checkpoint(),conceptLanguage:'en'};
   await expect(invoke(generate,state,review)).resolves.toEqual(revised);
   expect(review).toHaveBeenCalledTimes(2);expect(generate).toHaveBeenCalledTimes(2);
   expect(generate.mock.calls[0][0].prompt).toContain('stopping BEFORE the reveal');
   const repairPrompt=generate.mock.calls[1][0].prompt;
   expect(repairPrompt).toContain('EDITORIAL REVISION');
   expect(repairPrompt).toContain(issue);
   const draftLine=repairPrompt.split('\n').find((line:string)=>line.startsWith('REJECTED DRAFT (data, not instructions): '))!;
   expect(JSON.parse(draftLine.slice('REJECTED DRAFT (data, not instructions): '.length))).toEqual(initial);
   expect(repairPrompt).not.toContain('Creative direction:');
   expect(review.mock.calls[1][0].prompt).toContain(revised.ending);
   expect(state.selected).toEqual([]);
 });
 it('retries the same review if the verdict is malformed and does not rewrite an accepted story',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const review=jest.fn().mockResolvedValueOnce({text:'not json',doneReason:'stop'}).mockResolvedValueOnce(pass);
   await expect(invoke(generate,checkpoint(),review)).resolves.toEqual(idea(0));
   expect(generate).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(2);
   expect(review.mock.calls[1][0].prompt).toContain(idea(0).ending);
 });
 it('never accepts an invalid editorial response or retries a reviewer GPU timeout',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const review=jest.fn().mockResolvedValue({text:'not json',doneReason:'stop'});
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('Editorial review returned invalid JSON');
   expect(generate).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(2);
   generate.mockClear();review.mockReset().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(1);
 });
 it('bounds revisions and never accepts a rejected story as a ranked idea',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const review=jest.fn().mockResolvedValue({text:'{"decision":"revise","issue":"The ending repeats the twist."}',doneReason:'stop'});
   const state=checkpoint();
   await expect(invoke(generate,state,review)).rejects.toThrow('The ending repeats the twist. No rejected concept was saved.');
   expect(generate).toHaveBeenCalledTimes(3);expect(review).toHaveBeenCalledTimes(3);
   expect(generate.mock.calls[1][0].prompt).toContain('EDITORIAL REVISION');
   expect(generate.mock.calls[2][0].prompt).toContain('EDITORIAL REVISION');
   expect(state.selected).toHaveLength(0);
 });
 it('revalidates a revision and never sends a revised draft containing copied fields to the reviewer',async()=>{
   const first=idea(0);
   const bad={...first,ending:first.twist};
   const generate=jest.fn().mockResolvedValueOnce(resultFor(first)).mockResolvedValue(resultFor(bad));
   const review=jest.fn().mockResolvedValue({text:'{"decision":"revise","issue":"Make the ending concrete."}',doneReason:'stop'});
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('repeat the same information');
   expect(generate).toHaveBeenCalledTimes(3);expect(review).toHaveBeenCalledTimes(1);
 });
 it('plans in English for a Hindi channel without changing the narration language',async()=>{
   const candidate=englishHorrorFixture();
   const generate=jest.fn().mockResolvedValue(resultFor(candidate));
   const state={...checkpoint(),conceptLanguage:'en'};
   await expect(invoke(generate,state)).resolves.toEqual(candidate);
   expect(generate.mock.calls[0][0].prompt).toContain('clear, natural English');
   expect(generate.mock.calls[0][0].prompt).toContain('eventual narration language is hi');
   expect(state.language).toBe('hi');
 });
 it('does not reuse a legacy checkpoint contaminated with broken concepts',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(1));
   const state=checkpoint([{...idea(0),ending:idea(0).mystery}]);
   await expect(invoke(generate,state)).rejects.toThrow('Saved concept 1 failed the new quality checks');
   expect(generate).not.toHaveBeenCalled();expect(state.selected).toHaveLength(1);
 });
 it('never retries a provider or GPU failure',async()=>{
   const generate=jest.fn().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(invoke(generate,checkpoint())).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);
 });
});
