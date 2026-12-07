---
name: Decision
when: A question a person has to decide before the work goes on.
flow: 
parts: Question, Answer
part.question: What is to be decided, why it is due now, and every option with its consequences.
part.answer: What was decided, by whom and why. Fill it in only after a person has said yes.
fields: question!, options:longtext, answer:longtext, decided-on:date
card: decided-on
---
A decision waits for a person. Write the question and every option with its consequences under "Question"; never
fill "Answer" or "decided-on" yourself — only after a person decided, write what they said and the date. Tasks that
depend on the decision name it in `links:`.
