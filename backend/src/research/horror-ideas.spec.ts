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
 it('uses a separate editorial pass and discards a schema-valid but incoherent candidate',async()=>{
   const generate=jest.fn().mockResolvedValueOnce(answer(0)).mockResolvedValueOnce(answer(1));
   const review=jest.fn().mockResolvedValueOnce({text:'{"decision":"revise","issue":"The ending does not resolve the mystery."}',doneReason:'stop'}).mockResolvedValueOnce(pass);
   await expect(invoke(generate,checkpoint(),review)).resolves.toEqual(idea(1));
   expect(review).toHaveBeenCalledTimes(2);
   expect(generate.mock.calls[1][0].prompt).toContain('The ending does not resolve the mystery');
 });
 it('never accepts an invalid editorial response or retries a reviewer GPU timeout',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const review=jest.fn().mockResolvedValue({text:'not json',doneReason:'stop'});
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('Editorial review returned invalid JSON');
   expect(generate).toHaveBeenCalledTimes(2);
   generate.mockClear();review.mockReset().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(invoke(generate,checkpoint(),review)).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(1);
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
