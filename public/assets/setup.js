const form=document.querySelector('form[action="/setup"]');
form?.addEventListener('submit',event=>{
 // One submission: a second Continue would race the first.
 if(form.dataset.sent){event.preventDefault();return}
 form.dataset.sent='1';
 const value=event.submitter?.name==='skip'?'':form.dataset.website||form.elements.start_url?.value.trim()||'';
 let host='';try{host=new URL(value.includes('://')?value:'https://'+value).hostname}catch{}
 const progress=document.querySelector('#setup-progress');
 progress.textContent=form.dataset.website?'Opening your monitors…':host?`Adding ${host}…`:'Opening your first monitor…';
 progress.hidden=false;form.setAttribute('aria-busy','true');
});
