import { generateHorrorIdeas } from './horror-ideas';
const idea=(i:number)=>({
 title:'अनजान दरवाज़ा '+i,hook:'उस रात बंद कमरे से उसके नाम की आवाज़ आई।',premise:'एक चौकीदार रात की पाली में अपने गाँव के पुराने मकान की रखवाली करता है। अचानक बंद कमरे की खिड़की पर उसे एक नया संकेत दिखाई देता है। वह सच जानने का निर्णय लेता है।',
 mystery:'अनजान कमरे से संकेत क्यों आया '+i+'?',fear:'हर रात दरवाज़े के पीछे बदलती छाया दिखाई देती है।',
 twist:'पुराने संकेत की असली वजह उसके परिवार की भूली हुई घटना '+i+' थी।',ending:'वह अंतिम तस्वीर देखता है और समझ जाता है कि खतरा अभी भी उसके घर तक पहुँच चुका है।',
 foreshadowing:'पहले दृश्य में तस्वीर के पीछे छिपी तारीख़ दिखाई देती है।',
 curiosity:8,youtubePotential:7,clickPotential:8,retentionPotential:8,discussionPotential:6,thumbnailPotential:7,thumbnail:'खाली कमरे में बंद दरवाज़े की छाया।',
 whyWatch:'रहस्य दर्शक को लगातार नए सवाल देता है और अंत में पुरानी निशानी का अर्थ बदल देता है।',complexity:2,freshness:8,keywords:['रहस्य','हॉरर']
});
const answer=(n:number)=>({text:JSON.stringify({ideas:[idea(n),idea(n+1),idea(n+2)]}),doneReason:'stop'});
describe('detailed horror research',()=>{
 it('generates fifteen ranked distinct concepts in five bounded batches and retains all creative fields',async()=>{
   const generate=jest.fn();for(let i=0;i<15;i+=3)generate.mockResolvedValueOnce(answer(i));
   const result=await generateHorrorIdeas({generate},'local','No live YouTube evidence','hi');
   expect(generate).toHaveBeenCalledTimes(5);expect(result.ideas).toHaveLength(15);
   expect(generate.mock.calls[1][0].prompt).toContain('अनजान दरवाज़ा 0');
   expect(result.ideas[0].description).toContain('Major twist:');
   expect(result.ideas[0].description).toContain('Foreshadowing:');
   expect(result.ideas[0].rationale).toContain('Top 5 pick');
   expect(result.ideas[5].rationale).not.toContain('Top 5 pick');
   expect(result.ideas[14].rationale).toContain('Rank 15 of 15');
 });
 it('rejects recurring plot titles and does not return partial ideas',async()=>{
   const generate=jest.fn().mockResolvedValue(answer(0));
   await expect(generateHorrorIdeas({generate},'local','No live evidence','hi')).rejects.toThrow('batch 2 of 5');
   expect(generate).toHaveBeenCalledTimes(3);
 });
 it('never retries a provider or GPU failure',async()=>{
   const generate=jest.fn().mockRejectedValue(new Error('GPU reservation uncertain'));
   await expect(generateHorrorIdeas({generate},'local','No live evidence','hi')).rejects.toThrow('GPU reservation uncertain');
   expect(generate).toHaveBeenCalledTimes(1);
 });
});
