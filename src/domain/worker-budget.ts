// Cloudflare Workers Free allows 50 external subrequests per invocation (D1 and asset bindings count separately).
export const RUN_SUBREQUESTS=50,WATCH_SUBREQUESTS=3
// Leave room for the monitoring watch and for at least one notification (A, AAAA, POST).
// The rest can go to due checks, including canaries, redirects and configured attempts.
export const CHECK_SUBREQUESTS=RUN_SUBREQUESTS-WATCH_SUBREQUESTS-3
export class BudgetExhausted extends Error {constructor(){super('Scheduled run subrequest budget exhausted')}}
export class SubrequestBudget {
 constructor(public remaining:number){}
 /** Sets aside `count` for one unit of work; spending beyond it draws on what is still unreserved. */
 reserve(count:number){if(count>this.remaining)return null;this.remaining-=count;return new Allowance(this,count)}
}
export class Allowance {
 constructor(private budget:SubrequestBudget,private left:number){}
 get reserved(){return this.left}
 expand(count:number){
  if(count>this.budget.remaining)throw new BudgetExhausted();
  this.budget.remaining-=count;
  this.left+=count;
 }
 spend(count=1){
  const reserved=Math.min(this.left,count),extra=count-reserved;
  if(extra>this.budget.remaining)throw new BudgetExhausted();
  this.left-=reserved;
  this.budget.remaining-=extra;
 }
 release(){this.budget.remaining+=this.left;this.left=0}
}
