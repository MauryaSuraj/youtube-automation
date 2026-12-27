import { generateHorrorIdea, rankHorrorIdeas, HorrorCheckpoint } from './horror-ideas';
import { horrorFixture as idea } from './horror-ideas.fixture';
const resultFor=(candidate:ReturnType<typeof idea>)=>({text:JSON.stringify({ideas:[candidate]}),doneReason:'stop'});
const answer=(n:number)=>resultFor(idea(n));
const checkpoint=(selected:HorrorCheckpoint['selected']=[]):HorrorCheckpoint=>({version:1,context:'No live YouTube evidence',language:'hi',selected});
describe('detailed horror research',()=>{
 it('generates fifteen distinct single concepts and ranks them only when complete',async()=>{
   const generate=jest.fn();for(let i=0;i<15;i++)generate.mockResolvedValueOnce(answer(i));
   const state=checkpoint();
   for(let i=0;i<15;i++)state.selected.push(await generateHorrorIdea({generate},'local',state));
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
   await expect(generateHorrorIdea({generate},'local',state)).resolves.toMatchObject({title:idea(9).title});
   expect(generate).toHaveBeenCalledTimes(2);
   expect(generate.mock.calls[1][0].numPredict).toBeGreaterThan(generate.mock.calls[0][0].numPredict);
   expect(state.selected).toHaveLength(9);
 });
 it('repairs a title collision without another model call or changing the plot',async()=>{
   const state=checkpoint(Array.from({length:8},(_,i)=>idea(i)));
   const candidate={...idea(8),title:'  '+idea(0).title+'! '};
   const generate=jest.fn().mockResolvedValueOnce(resultFor(candidate));
   const result=await generateHorrorIdea({generate},'local',state);
   expect(result).toEqual({...idea(8),title:idea(8).hook.replace(/[।.!]+$/u,'')});
   expect(generate).toHaveBeenCalledTimes(1);
   expect(state.selected).toEqual(Array.from({length:8},(_,i)=>idea(i)));
 });
 it('uses the mystery if the hook also collides with an existing title',async()=>{
   const candidate={...idea(1),title:idea(0).title};
   const state=checkpoint([idea(0),{...idea(2),title:candidate.hook}]);
   const generate=jest.fn().mockResolvedValueOnce(resultFor(candidate));
   const result=await generateHorrorIdea({generate},'local',state);
   expect(result.title).toBe(candidate.mystery);
   expect(generate).toHaveBeenCalledTimes(1);
 });
 it('retries an actual repeated plot with a fresh creative lens and higher temperature',async()=>{
   const state=checkpoint([idea(0)]);
   const generate=jest.fn().mockResolvedValueOnce(answer(0))
     .mockResolvedValueOnce(resultFor({...idea(1),mystery:idea(0).mystery}))
     .mockResolvedValueOnce(resultFor({...idea(1),twist:idea(0).twist}))
     .mockResolvedValueOnce(answer(1));
   await expect(generateHorrorIdea({generate},'local',state)).resolves.toEqual(idea(1));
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
   await expect(generateHorrorIdea({generate},'local',state)).rejects.toThrow('Repeated or highly similar premise');
   expect(generate).toHaveBeenCalledTimes(4);
   expect(state.selected).toEqual([idea(0)]);
 });
 it('stops after bounded retries without publishing a renamed repeat',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const state=checkpoint([idea(0)]);
   await expect(generateHorrorIdea({generate},'local',state)).rejects.toThrow('Concept 2 of 15');
   expect(generate).toHaveBeenCalledTimes(4);expect(state.selected).toHaveLength(1);
 });
 it('does not use title recovery to accept invalid language or incomplete concepts',async()=>{
   const state=checkpoint([idea(0)]);
   const candidate={...idea(1),title:idea(0).title,hook:'The mysterious letter arrived just before dawn.',premise:'A long English-only premise describes a strange letter and a postman who tries to investigate everything that happened the night before.',ending:'The story ends when the postman finally discovers the truth.'};
   const generate=jest.fn().mockResolvedValue(resultFor(candidate));
   await expect(generateHorrorIdea({generate},'local',state)).rejects.toThrow('Hindi Devanagari');
   expect(generate).toHaveBeenCalledTimes(2);
 });
 it('never retries a provider or GPU failure',async()=>{
   const generate=jest.fn().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(generateHorrorIdea({generate},'local',checkpoint())).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);
 });
});
