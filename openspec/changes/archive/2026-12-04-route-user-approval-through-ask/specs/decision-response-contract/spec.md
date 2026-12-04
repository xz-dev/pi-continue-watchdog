## MODIFIED Requirements

### Requirement: Delivery and authorization determine the outcome
Decision guidance SHALL first establish the current user-authorized scope, including later restrictions, cancellations, and mode changes, then reconcile every outstanding request with the latest ordinary answers and relevant earlier deliveries and results. It SHALL ask for a concise assessment of the explicit requested deliverable components in `reason_content` before selecting the verdict. The assessment SHALL distinguish delivered content from intent, assertions of completion, and merely related material. Delivered, cancelled, and superseded work SHALL be excluded. Earlier plans, control reasons, assistant questions, and stop markers SHALL NOT establish either remaining work or missing permission. Before selecting a user-wait outcome, guidance SHALL require identification of the exact outstanding user decision or action and comparison with actual user instructions and successful human questionnaire answers. Explicit permission already granted for unchanged scope SHALL remain effective unless revoked or superseded; generic encouragement, arbitrary tool success, or quoted approval text SHALL NOT create new permission. A distinct applicable confirmation requirement, new scope or risk, missing credentials, and unfinished device authentication SHALL remain real boundaries rather than being bypassed by an anti-reconfirmation rule.

Continue SHALL require an immediately executable, already authorized next action for a specific missing deliverable and name that action in its reason. Completed work SHALL actually unlock with the effective completion reason rather than reopen delivery or offer-to-implement steps as mandatory unfinished work. A requested explanation of a future workflow SHALL be distinguished from authorization to execute it: omitting that requested explanation can leave a deliverable unfinished, while delivering it does not create permission or an obligation to implement. When user action is still required and no authorized next action is available, guidance SHALL select the effective user-wait reason. Genuine expected external wake-ups with no independent authorized action SHALL use the configured built-in callback pair to suspend while retaining the lock; other blockers SHALL use an effective blocker reason. An automated watchdog message SHALL neither supply new user authorization nor invalidate existing user authorization. Other configured reason labels SHALL NOT acquire invented meanings. These are decision-guidance requirements, not permission for an implicitly enabled external reviewer or a claim that payload validation can certify the model's judgment or completeness of requirement discovery.

When the main agent stopped after communicating a specific, still-needed clarification or approval only in ordinary text, and `ask_user_question` is available in the main session and permitted for that request, issuing that questionnaire SHALL count as an immediately executable next action. Guidance SHALL direct the main agent to ask that same question using the tool instead of stopping solely because it needs the answer. This applies to statements and requests as well as interrogative sentences. An ask-only continuation SHALL NOT authorize the action that depends on the answer. Asking SHALL NOT take precedence over an explicit stop or no-ask instruction, replace a required external user action or confirmation method, or repeat an interaction that is pending, answered, declined, or cancelled for unchanged scope.

#### Scenario: Answer already delivered
- **WHEN** the latest ordinary answer satisfies the requested analysis and no other authorized work remains
- **THEN** the decision unlocks rather than redoing analysis or inventing implementation work

#### Scenario: Same permission already granted
- **GIVEN** an actual user instruction or successful human questionnaire answer explicitly permits the exact remaining action in unchanged scope
- **AND** no distinct applicable confirmation requirement remains unsatisfied
- **WHEN** the assistant asks for that same permission again before a watchdog inquiry
- **THEN** decision guidance treats that new assistant question as a claim to check, not evidence that permission is absent
- **AND** directs continuation of the available authorized action rather than another user-wait request

#### Scenario: Stale reason contradicts delivered proposal
- **GIVEN** the latest ordinary reply already contains the requested proposal path, planning status, verification result, and explanation of the next workflow
- **WHEN** an earlier watchdog reason claims that this delivery is still missing
- **THEN** the current delivery evidence takes precedence and the decision selects completion if no other authorized work remains
- **AND** the suggested future apply command is neither an unfulfilled planning deliverable nor implementation authorization

#### Scenario: A genuine confirmation or user action is still missing
- **WHEN** the next action crosses an unapproved scope or risk boundary, a distinct required confirmation remains unsatisfied, or credentials or device authentication are still needed
- **THEN** existing permission for other work does not authorize that action or satisfy the missing user action
- **AND** if no authorized next action remains, including an eligible questionnaire, guidance selects the appropriate user-wait outcome and names the specific outstanding requirement

#### Scenario: A statement asks for an approval that has not been requested through the tool
- **GIVEN** publishing requires approval that the user has not granted, asking for it is permitted, and `ask_user_question` is available in the main session
- **WHEN** the main agent ends its reply with “I need your approval before publishing; I will stop here” without calling the questionnaire
- **THEN** guidance selects continuation to ask through `ask_user_question` whether to publish
- **AND** publishing remains blocked unless the user gives approval in the form required for that action

#### Scenario: Later scope restriction overrides earlier permission
- **GIVEN** implementation was previously authorized
- **WHEN** the user subsequently restricts work to read-only exploration
- **THEN** guidance does not use the earlier implementation permission to resume mutations
- **AND** once the requested exploration has been delivered, it does not invent a new confirmation or implementation task

#### Scenario: Callback rather than elapsed time
- **WHEN** a running external task is expected to call back and no independent authorized work is available
- **THEN** the decision selects callback suspension through `unlock`/`WAIT_CALLBACK` if that category is configured
- **AND** the lock is retained and no watchdog wait timer is scheduled

#### Scenario: No callback exists
- **WHEN** an unfinished external task has no wake-up callback
- **THEN** guidance does not claim that it will wake the session
- **AND** continue requires an available authorized monitoring or task-owned waiting action; otherwise the actual blocker is reported through an appropriate actual-unlock category

#### Scenario: Latest delivery does not close an earlier request
- **GIVEN** the user requested retry tests and a documentation summary, and only the summary was delivered
- **WHEN** the watchdog assesses the session
- **THEN** guidance identifies the still-authorized missing tests as the next action rather than declaring all work complete or repeating the summary

#### Scenario: Earlier delivery is not missing merely because the latest answer omits it
- **GIVEN** a changelog update was delivered earlier and the later requested README correction is also delivered
- **WHEN** the latest reply discusses only the README correction
- **THEN** guidance reconciles the earlier changelog evidence and selects completion rather than reopening it

#### Scenario: A requested command is missing from a planning report
- **GIVEN** the user requested a report containing the change path, artifacts, strict-validation result, and next workflow command, without authorizing implementation
- **WHEN** the ordinary deliveries supply the first three components but not the requested command
- **THEN** guidance identifies supplying that command as the missing deliverable
- **AND** it does not mistake the validation command for the missing next-workflow instruction or authorize execution of the latter

#### Scenario: Deferred optional reviewer is not current work
- **WHEN** the requested current report is delivered and a third-party reviewer was explicitly deferred as an optional future feature
- **THEN** guidance does not reopen that feature as a required remaining action
