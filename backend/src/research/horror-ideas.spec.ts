import { generateHorrorIdea, rankHorrorIdeas, HorrorCheckpoint } from './horror-ideas';
import { horrorFixture as idea } from './horror-ideas.fixture';
const answer=(n:number)=>({text:JSON.stringify({ideas:[idea(n)]}),doneReason:'stop'});
const checkpoint=(selected:HorrorCheckpoint['selected']=[]):HorrorCheckpoint=>({version:1,context:'No live YouTube evidence',language:'hi',selected});
describe('detailed horror research',()=>{
 it('generates fifteen distinct single concepts and ranks them only when complete',async()=>{
   const generate=jest.fn();for(let i=0;i<15;i++)generate.mockResolvedValueOnce(answer(i));
   const state=checkpoint();
   for(let i=0;i<15;i++)state.selected.push(await generateHorrorIdea({generate},'local',state));
   const result=rankHorrorIdeas(state.selected);
   expect(generate).toHaveBeenCalledTimes(15);expect(result.ideas).toHaveLength(15);
   expect(generate.mock.calls[1][0].prompt).toContain('अनजान दरवाज़ा 0');
   expect(generate.mock.calls[0][0].formatSchema.properties.ideas.maxItems).toBe(1);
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
 it('rejects recurring plot titles without changing saved concepts',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   const state=checkpoint([idea(0)]);
   await expect(generateHorrorIdea({generate},'local',state)).rejects.toThrow('Concept 2 of 15');
   expect(generate).toHaveBeenCalledTimes(2);expect(state.selected).toHaveLength(1);
 });
 it('never retries a provider or GPU failure',async()=>{
   const generate=jest.fn().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(generateHorrorIdea({generate},'local',checkpoint())).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);
 });
});
