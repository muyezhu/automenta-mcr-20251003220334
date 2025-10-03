// src/strategyExecutor.js
const logger = require('./logger');
const { prompts, fillTemplate } = require('./prompts');
const { MCRError, ErrorCodes } = require('./errors');

/**
 * @file src/strategyExecutor.js
 * Implements the StrategyExecutor class responsible for running JSON-defined translation strategy workflows.
 */
// NOTE: The require statements for logger, prompts, and errors were already present at the top of the file.
// The duplicated lines below were removed.
// const logger = require('./logger');
// const { prompts, fillTemplate } = require('./prompts');
// const { MCRError, ErrorCodes } = require('./errors');

/**
 * Converts a Structured Intermediate Representation (SIR) JSON object into Prolog clauses.
 * This function is a core part of strategies that use SIR.
 * @param {object | object[]} sirJson - The SIR JSON data, can be a single SIR object or an array of SIR objects.
 * @param {string} [strategyName='UnknownStrategy'] - The name of the strategy, for logging purposes.
 * @returns {string[]} An array of Prolog clause strings.
 * @throws {MCRError} If the SIR JSON structure is invalid or arguments are of unexpected types.
 */
function convertSirToProlog(sirJson, strategyName = 'UnknownStrategy') {
  const clauses = [];
  const formatTerm = (term) => {
    if (
      !term ||
      typeof term.predicate !== 'string' ||
      !Array.isArray(term.arguments)
    ) {
      throw new MCRError(
        ErrorCodes.INVALID_SIR_STRUCTURE,
        `Invalid term structure in SIR JSON: ${JSON.stringify(term)}`
      );
    }
    let predicateToFormat = term.predicate;
    // Basic atom validation/quoting (simplified)
    if (!/^[a-z_][a-zA-Z0-9_]*$/.test(predicateToFormat)) {
      predicateToFormat = `'${predicateToFormat.replace(/'/g, "''")}'`;
    }

    const formatArgument = (arg) => {
      if (Array.isArray(arg)) {
        const formattedListArgs = arg.map(formatArgument).join(',');
        return `[${formattedListArgs}]`;
      }
      if (typeof arg === 'number') {
        return arg.toString();
      }
      if (typeof arg !== 'string') {
        throw new MCRError(
          ErrorCodes.INVALID_SIR_ARGUMENT,
          `Argument is not a string, number or array: ${JSON.stringify(arg)}`
        );
      }
      if (arg.match(/^[A-Z_][a-zA-Z0-9_]*$/)) return arg; // Variable
      if (arg.match(/^-?\d+(\.\d+)?$/) && !isNaN(parseFloat(arg))) return arg; // Number as string
      if (arg.match(/^[a-z_][a-zA-Z0-9_]*$/)) return arg; // Simple atom
      const escapedArg = arg.replace(/'/g, "''"); // Basic escaping
      return `'${escapedArg}'`;
    };

    const formattedArgs = term.arguments.map(formatArgument);
    return `${predicateToFormat}(${formattedArgs.join(',')})`;
  };

  const processSingleSirItem = (item) => {
    if (item.statementType === 'fact' && item.fact) {
      let clause = formatTerm(item.fact);
      if (item.fact.isNegative) {
        // Handle isNegative property
        clause = `not(${clause})`;
      }
      clauses.push(`${clause}.`);
    } else if (
      item.statementType === 'rule' &&
      item.rule &&
      item.rule.head &&
      Array.isArray(item.rule.body)
    ) {
      const headStr = formatTerm(item.rule.head);
      if (item.rule.body.length === 0) {
        clauses.push(`${headStr}.`);
      } else {
        const bodyStr = item.rule.body
          .map((bodyTerm) => {
            let term = formatTerm(bodyTerm);
            if (bodyTerm.isNegative) {
              // Handle isNegative property for body terms
              term = `not(${term})`;
            }
            return term;
          })
          .join(', ');
        clauses.push(`${headStr} :- ${bodyStr}.`);
      }
    } else {
      logger.warn(
        `[${strategyName}] Invalid SIR structure for item: ${JSON.stringify(item)}`
      );
      // Not throwing an error here to be lenient, but could be stricter
    }
  };

  if (Array.isArray(sirJson)) {
    sirJson.forEach(processSingleSirItem);
  } else if (
    typeof sirJson === 'object' &&
    sirJson !== null &&
    sirJson.statementType
  ) {
    processSingleSirItem(sirJson);
  } else if (sirJson && Object.keys(sirJson).length > 0) {
    // Check if it's a non-empty object that doesn't match expected structure
    logger.warn(
      `[${strategyName}] Unexpected SIR JSON format. Expected object with statementType or array of such objects. Received: ${JSON.stringify(sirJson).substring(0, 200)}`
    );
    // Potentially throw new MCRError(ErrorCodes.INVALID_SIR_STRUCTURE, `Unexpected SIR JSON format.`);
  }
  // If sirJson is empty or null, clauses will remain empty, which is acceptable.

  return clauses;
}

const PROLOG_ATOM_REGEX = /^[a-z_][a-zA-Z0-9_]*$/;
const PROLOG_VARIABLE_REGEX = /^[A-Z_][a-zA-Z0-9_]*$/;
const NUMERIC_REGEX = /^-?\d+(?:\.\d+)?$/;
const PATH_TOKEN_REGEX = /[^.[\]]+/g;

function formatPrologIdentifier(identifier) {
  if (typeof identifier !== 'string') {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Expected predicate/atom identifier to be a string, received ${typeof identifier}`
    );
  }
  if (PROLOG_ATOM_REGEX.test(identifier)) {
    return identifier;
  }
  const escaped = identifier.replace(/'/g, "''");
  return `'${escaped}'`;
}

function formatLogicalFormStringTerm(value) {
  if (value === undefined || value === null) {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      'Encountered null/undefined literal in logical form.'
    );
  }
  if (typeof value === 'number') {
    return value.toString();
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  throw new MCRError(
    ErrorCodes.INVALID_LOGICAL_FORM,
    `Unsupported literal type: ${typeof value}.`
  );
}

function formatLogicalFormArgument(arg, strategyName, contextPath = '') {
  const contextLabel = contextPath ? ` (${contextPath})` : '';
  if (Array.isArray(arg)) {
    return `[${arg
      .map((item, index) =>
        formatLogicalFormArgument(item, strategyName, `${contextPath}[${index}]`)
      )
      .join(', ')}]`;
  }
  if (arg === null || arg === undefined) {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Argument is ${arg}${contextLabel}.`
    );
  }
  if (typeof arg === 'number') {
    return arg.toString();
  }
  if (typeof arg === 'string') {
    if (PROLOG_VARIABLE_REGEX.test(arg)) {
      return arg;
    }
    if (NUMERIC_REGEX.test(arg)) {
      return arg;
    }
    if (PROLOG_ATOM_REGEX.test(arg)) {
      return arg;
    }
    const escaped = arg.replace(/'/g, "''");
    return `'${escaped}'`;
  }
  if (typeof arg === 'boolean') {
    return arg ? 'true' : 'false';
  }
  if (typeof arg === 'object') {
    if (Object.prototype.hasOwnProperty.call(arg, 'raw')) {
      if (typeof arg.raw !== 'string') {
        throw new MCRError(
          ErrorCodes.INVALID_LOGICAL_FORM,
          `Raw argument value must be a string${contextLabel}.`
        );
      }
      return arg.raw;
    }
    if (Object.prototype.hasOwnProperty.call(arg, 'type')) {
      switch (arg.type) {
        case 'variable': {
          if (!PROLOG_VARIABLE_REGEX.test(arg.name || '')) {
            throw new MCRError(
              ErrorCodes.INVALID_LOGICAL_FORM,
              `Invalid variable name "${arg.name}"${contextLabel}.`
            );
          }
          return arg.name;
        }
        case 'atom':
          return formatPrologIdentifier(arg.value);
        case 'number': {
          const numberValue =
            typeof arg.value === 'number'
              ? arg.value.toString()
              : typeof arg.value === 'string' && NUMERIC_REGEX.test(arg.value)
              ? arg.value
              : null;
          if (numberValue === null) {
            throw new MCRError(
              ErrorCodes.INVALID_LOGICAL_FORM,
              `Invalid numeric value for argument${contextLabel}.`
            );
          }
          return numberValue;
        }
        case 'string': {
          const stringValue =
            typeof arg.value === 'string'
              ? arg.value
              : arg.value === undefined || arg.value === null
              ? ''
              : String(arg.value);
          const escaped = stringValue.replace(/'/g, "''");
          return `'${escaped}'`;
        }
        case 'boolean':
          return arg.value ? 'true' : 'false';
        case 'list': {
          if (!Array.isArray(arg.elements)) {
            throw new MCRError(
              ErrorCodes.INVALID_LOGICAL_FORM,
              `List argument missing 'elements' array${contextLabel}.`
            );
          }
          const elements = arg.elements.map((item, index) =>
            formatLogicalFormArgument(item, strategyName, `${contextPath}[${index}]`)
          );
          if (arg.tail !== undefined) {
            const tail = formatLogicalFormArgument(
              arg.tail,
              strategyName,
              `${contextPath}[tail]`
            );
            return `[${elements.join(', ')} | ${tail}]`;
          }
          return `[${elements.join(', ')}]`;
        }
        case 'structure':
        case 'term':
        case 'compound':
          return formatLogicalFormTerm(arg, strategyName, contextPath);
        default:
          throw new MCRError(
            ErrorCodes.INVALID_LOGICAL_FORM,
            `Unsupported logical form argument type "${arg.type}"${contextLabel}.`
          );
      }
    }
    if (typeof arg.predicate === 'string') {
      return formatLogicalFormTerm(arg, strategyName, contextPath);
    }
  }
  throw new MCRError(
    ErrorCodes.INVALID_LOGICAL_FORM,
    `Unsupported argument structure ${JSON.stringify(arg)}${contextLabel}.`
  );
}

function formatLogicalFormTerm(term, strategyName, contextPath = '') {
  if (!term || typeof term !== 'object') {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Invalid logical form term at ${contextPath || 'unknown location'}.`
    );
  }
  if (term.type && term.type !== 'term' && term.type !== 'structure' && term.type !== 'compound') {
    if (term.type === 'fact' || term.type === 'literal') {
      // Allow fact/literal wrappers to fall through to predicate
    } else if (term.type === 'negation') {
      const inner = term.literal || term.value;
      const formattedInner = formatLogicalFormTerm(
        inner,
        strategyName,
        `${contextPath}.literal`
      );
      return `not(${formattedInner})`;
    }
  }
  const predicateSource = term.predicate || term.functor;
  if (typeof predicateSource !== 'string') {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Term is missing a predicate at ${contextPath || 'unknown location'}.`
    );
  }
  const predicate = formatPrologIdentifier(predicateSource);
  const args = Array.isArray(term.args) ? term.args : [];
  if (args.length === 0) {
    return predicate;
  }
  const formattedArgs = args.map((arg, index) =>
    formatLogicalFormArgument(arg, strategyName, `${contextPath}.args[${index}]`)
  );
  return `${predicate}(${formattedArgs.join(', ')})`;
}

function formatLogicalFormLiteral(literal, strategyName, contextPath = '') {
  const contextLabel = contextPath || 'literal';
  if (literal === null || literal === undefined) {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Encountered ${literal} while formatting ${contextLabel}.`
    );
  }
  if (typeof literal === 'string' || typeof literal === 'number') {
    return formatLogicalFormStringTerm(literal);
  }
  if (typeof literal === 'boolean') {
    return literal ? 'true' : 'false';
  }
  if (typeof literal !== 'object') {
    throw new MCRError(
      ErrorCodes.INVALID_LOGICAL_FORM,
      `Unsupported literal type ${typeof literal} at ${contextLabel}.`
    );
  }

  let negated = Boolean(literal.negated || literal.isNegative);
  let termCandidate = literal.term || literal.literal || literal.head || literal;

  if (literal.type === 'negation') {
    negated = !negated;
    termCandidate = literal.literal || literal.value;
  }

  if (literal.type === 'fact' && literal.fact) {
    termCandidate = literal.fact;
  }

  if (termCandidate && termCandidate.term) {
    termCandidate = termCandidate.term;
  }

  const formatted =
    typeof termCandidate === 'string' || typeof termCandidate === 'number'
      ? formatLogicalFormStringTerm(termCandidate)
      : formatLogicalFormTerm(termCandidate, strategyName, contextPath);

  return negated ? `not(${formatted})` : formatted;
}

function normalizeLogicalFormItems(lfJson) {
  if (Array.isArray(lfJson)) {
    return lfJson;
  }
  if (lfJson && Array.isArray(lfJson.clauses)) {
    return lfJson.clauses;
  }
  if (lfJson && Array.isArray(lfJson.items)) {
    return lfJson.items;
  }
  return [lfJson];
}

function convertLogicalFormToProlog(
  lfJson,
  strategyName = 'UnknownStrategy'
) {
  try {
    const items = normalizeLogicalFormItems(lfJson);
    const clauses = [];

    items.forEach((item, index) => {
      if (!item || typeof item !== 'object') {
        throw new MCRError(
          ErrorCodes.INVALID_LOGICAL_FORM,
          `Logical form item at index ${index} is not an object.`
        );
      }

      const ruleContainer = item.rule && typeof item.rule === 'object' ? item.rule : item;
      const isRule =
        (item.type && item.type.toLowerCase() === 'rule') ||
        (ruleContainer.head &&
          (Array.isArray(ruleContainer.body) || ruleContainer.body === undefined));

      if (isRule) {
        const headSource = ruleContainer.head;
        if (!headSource) {
          throw new MCRError(
            ErrorCodes.INVALID_LOGICAL_FORM,
            `Rule item at index ${index} is missing a head literal.`
          );
        }
        const formattedHead = formatLogicalFormLiteral(
          headSource,
          strategyName,
          `items[${index}].head`
        );
        const bodySource = Array.isArray(ruleContainer.body)
          ? ruleContainer.body
          : [];
        const formattedBody = bodySource
          .map((literal, bodyIndex) =>
            formatLogicalFormLiteral(
              literal,
              strategyName,
              `items[${index}].body[${bodyIndex}]`
            )
          )
          .filter((segment) => segment && segment.length > 0);
        if (formattedBody.length > 0) {
          clauses.push(`${formattedHead} :- ${formattedBody.join(', ')}.`);
        } else {
          clauses.push(`${formattedHead}.`);
        }
      } else {
        const literalSource =
          item.literal || item.term || item.fact || item;
        const formattedLiteral = formatLogicalFormLiteral(
          literalSource,
          strategyName,
          `items[${index}]`
        );
        clauses.push(`${formattedLiteral}.`);
      }
    });

    return clauses;
  } catch (error) {
    if (error instanceof MCRError) {
      throw error;
    }
    throw new MCRError(
      ErrorCodes.LOGICAL_FORM_CONVERSION_FAILED,
      `Failed to convert logical form to Prolog: ${error.message}`,
      { originalError: error.message }
    );
  }
}

function getValueAtPath(source, pathExpression) {
  if (!pathExpression) {
    return undefined;
  }
  if (source === null || source === undefined) {
    return undefined;
  }
  const tokens = pathExpression.match(PATH_TOKEN_REGEX);
  if (!tokens) {
    return undefined;
  }
  let current = source;
  for (const token of tokens) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(token);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
    } else {
      current = current[token];
    }
  }
  return current;
}

function evaluateBranchCondition(branch, routerValue, executionState) {
  const conditionType = (branch.condition || 'default').toLowerCase();
  switch (conditionType) {
    case 'default':
      return true;
    case 'property_exists': {
      if (!branch.property) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'property' for condition 'property_exists'.`
        );
      }
      const value = getValueAtPath(routerValue, branch.property);
      return value !== undefined && value !== null;
    }
    case 'property_not_exists': {
      if (!branch.property) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'property' for condition 'property_not_exists'.`
        );
      }
      const value = getValueAtPath(routerValue, branch.property);
      return value === undefined || value === null;
    }
    case 'property_equals': {
      if (!branch.property) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'property' for condition 'property_equals'.`
        );
      }
      const value = getValueAtPath(routerValue, branch.property);
      return value === branch.value;
    }
    case 'property_not_equals': {
      if (!branch.property) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'property' for condition 'property_not_equals'.`
        );
      }
      const value = getValueAtPath(routerValue, branch.property);
      return value !== branch.value;
    }
    case 'property_truthy': {
      const value = getValueAtPath(routerValue, branch.property);
      return Boolean(value);
    }
    case 'property_falsy': {
      const value = getValueAtPath(routerValue, branch.property);
      return !value;
    }
    case 'value_equals':
      return routerValue === branch.value;
    case 'value_not_equals':
      return routerValue !== branch.value;
    case 'value_truthy':
      return Boolean(routerValue);
    case 'value_falsy':
      return !routerValue;
    case 'variable_truthy': {
      if (!branch.variable) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'variable' for condition 'variable_truthy'.`
        );
      }
      return Boolean(executionState[branch.variable]);
    }
    case 'variable_falsy': {
      if (!branch.variable) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_NODE,
          `Conditional branch is missing 'variable' for condition 'variable_falsy'.`
        );
      }
      return !executionState[branch.variable];
    }
    default:
      throw new MCRError(
        ErrorCodes.INVALID_STRATEGY_NODE,
        `Unsupported conditional branch condition '${branch.condition}'.`
      );
  }
}

function applyBranchAssignments(branch, routerValue, executionState, strategyId, nodeId) {
  if (!Array.isArray(branch.set_variables)) {
    return;
  }
  branch.set_variables.forEach((assignment, index) => {
    if (!assignment || typeof assignment !== 'object') {
      logger.warn(
        `[${strategyId}] Conditional node ${nodeId}: Ignoring invalid set_variables entry at index ${index}.`
      );
      return;
    }
    const { name } = assignment;
    if (!name || typeof name !== 'string') {
      logger.warn(
        `[${strategyId}] Conditional node ${nodeId}: set_variables entry at index ${index} is missing a valid 'name'.`
      );
      return;
    }
    const source = assignment.source ||
      (Object.prototype.hasOwnProperty.call(assignment, 'path')
        ? 'property'
        : Object.prototype.hasOwnProperty.call(assignment, 'value')
        ? 'literal'
        : Object.prototype.hasOwnProperty.call(assignment, 'variable')
        ? 'variable'
        : 'property');
    let valueToAssign;
    switch (source) {
      case 'property':
        valueToAssign = getValueAtPath(routerValue, assignment.path);
        break;
      case 'literal':
        valueToAssign = assignment.value;
        break;
      case 'variable':
        valueToAssign = executionState[assignment.variable];
        break;
      case 'input':
        valueToAssign = routerValue;
        break;
      default:
        logger.warn(
          `[${strategyId}] Conditional node ${nodeId}: Unsupported source '${source}' in set_variables for '${name}'.`
        );
        return;
    }
    if (assignment.stringify) {
      try {
        const spacing = assignment.stringify === 'compact' ? 0 : 2;
        valueToAssign = JSON.stringify(valueToAssign, null, spacing);
      } catch (error) {
        logger.warn(
          `[${strategyId}] Conditional node ${nodeId}: Failed to stringify value for '${name}': ${error.message}`
        );
      }
    }
    executionState[name] = valueToAssign;
  });
}

/**
 * @class StrategyExecutor
 * Executes a translation strategy defined by a JSON object.
 * The strategy JSON outlines a workflow graph of nodes (operations) and edges (data flow).
 */
class StrategyExecutor {
  /**
   * Creates an instance of StrategyExecutor.
   * @param {object} strategyJson - The parsed JSON object defining the strategy.
   *                                Must include `id`, `name`, `nodes`, and `edges`.
   * @throws {MCRError} If the strategyJson is invalid or missing required fields.
   */
  constructor(strategyJson) {
    if (
      !strategyJson ||
      !strategyJson.id ||
      !Array.isArray(strategyJson.nodes) ||
      !Array.isArray(strategyJson.edges)
    ) {
      throw new MCRError(
        ErrorCodes.INVALID_STRATEGY_DEFINITION,
        `Strategy JSON is invalid or missing required fields (id, nodes, edges). Provided: ${JSON.stringify(strategyJson)}`
      );
    }
    this.strategy = strategyJson;
    this.nodeMap = new Map(strategyJson.nodes.map((node) => [node.id, node]));
    this.adjacencyMap = new Map();
    strategyJson.edges.forEach((edge) => {
      if (!this.adjacencyMap.has(edge.from)) {
        this.adjacencyMap.set(edge.from, []);
      }
      this.adjacencyMap.get(edge.from).push(edge.to);
    });

    logger.info(
      `[StrategyExecutor] Initialized for strategy: ${this.strategy.id}`
    );
  }

  _findStartNode() {
    const targetNodeIds = new Set(this.strategy.edges.map((edge) => edge.to));
    const startNodes = this.strategy.nodes.filter(
      (node) => !targetNodeIds.has(node.id)
    );
    if (startNodes.length === 0) {
      throw new MCRError(
        ErrorCodes.INVALID_STRATEGY_DEFINITION,
        `Strategy ${this.strategy.id} has no start node (a node with no incoming edges).`
      );
    }
    if (startNodes.length > 1) {
      // This could be supported if we define a clear entry point or allow multiple parallel starts.
      // For now, assume one clear starting point for simplicity in Phase 1.
      logger.warn(
        `[StrategyExecutor] Strategy ${this.strategy.id} has multiple potential start nodes. Using the first one found: ${startNodes[0].id}.`
      );
    }
    return startNodes[0];
  }

  /**
   * Executes the strategy workflow.
   * @param {ILlmProvider} llmProvider - An instance of an LLM provider.
   * @param {IReasonProvider} reasonerService - An instance of a reasoner service provider.
   * @param {object} initialContext - The initial context for the execution,
   *                                  e.g., { naturalLanguageText, existingFacts, ontologyRules, lexiconSummary }
   *                                  or { naturalLanguageQuestion, existingFacts, ontologyRules, lexiconSummary }
   * @returns {Promise<any>} The final output of the strategy.
   * @throws {MCRError} If execution fails at any step or the graph is malformed.
   */
  async execute(llmProvider, reasonerService, initialContext) {
    logger.info(
      `[StrategyExecutor] Executing strategy "${this.strategy.id}"...`
    );
    const executionState = { ...initialContext }; // Holds variables like sir_json_string, prolog_clauses etc.
    const visited = new Set();
    const queue = [this._findStartNode().id]; // Start with the ID of the start node

    let finalOutput; // To store the output of the designated final node if one exists
    // const accumulatedCost = { // This variable is unused
    //   // Initialize accumulated cost
    //   prompt_tokens: 0,
    //   completion_tokens: 0,
    //   total_tokens: 0,
    //   details: [], // To store costData from each LLM call if needed
    // };

    while (queue.length > 0) {
      const currentNodeId = queue.shift();

      if (visited.has(currentNodeId)) {
        // This could indicate a cycle if not handled carefully, or just re-visiting in a DAG.
        // For simple linear flows or DAGs, this might be okay if inputs are stable.
        // For now, processing a node once. Complex graphs might need different handling.
        logger.debug(
          `[StrategyExecutor] Skipping already visited node: ${currentNodeId}`
        );
        continue;
      }

      const node = this.nodeMap.get(currentNodeId);
      if (!node) {
        throw new MCRError(
          ErrorCodes.INVALID_STRATEGY_DEFINITION,
          `Node ${currentNodeId} not found in strategy ${this.strategy.id}`
        );
      }

      logger.debug(
        `[StrategyExecutor] Processing node: ${node.id} (Type: ${node.type})`
      );
      visited.add(currentNodeId);

      let output;
      let overriddenNextNodeIds;
      try {
        switch (node.type) {
          case 'LLM_Call': {
            let systemPrompt, userPrompt;
            const templateContext = {
              ...executionState,
              llm_model_id:
                node.model || initialContext.llm_model_id || 'default_model',
            };

            if (node.prompt_text && node.prompt_text.user) {
              systemPrompt = node.prompt_text.system || ''; // Default to empty string if system prompt not provided
              userPrompt = fillTemplate(node.prompt_text.user, templateContext);
              logger.debug(
                `[StrategyExecutor] Node ${node.id}: Using embedded prompt text.`
              );
            } else if (node.prompt_template_name) {
              const promptTemplate = prompts[node.prompt_template_name];
              if (!promptTemplate) {
                throw new MCRError(
                  ErrorCodes.PROMPT_TEMPLATE_NOT_FOUND,
                  `Prompt template "${node.prompt_template_name}" not found for node ${node.id}.`
                );
              }
              systemPrompt = promptTemplate.system;
              userPrompt = fillTemplate(promptTemplate.user, templateContext);
              logger.debug(
                `[StrategyExecutor] Node ${node.id}: Using named prompt template '${node.prompt_template_name}'. Context keys: ${Object.keys(templateContext).join(', ')}`
              );
            } else {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `LLM_Call node ${node.id} missing required 'prompt_template_name' or 'prompt_text' property.`
              );
            }

            const llmResult = await llmProvider.generate(
              systemPrompt,
              userPrompt
            );
            output = llmResult.text;
            // TODO: Accumulate llmResult.costData into totalCost for the execution
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: LLM call completed. Output length: ${output?.length}`
            );
            break;
          }
          case 'Parse_JSON':
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Parse_JSON node ${node.id} missing 'input_variable'.`
              );
            }
            const jsonString = executionState[node.input_variable];
            if (typeof jsonString !== 'string') {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for Parse_JSON node ${node.id} (variable '${node.input_variable}') is not a string. Found: ${typeof jsonString}`
              );
            }
            try {
              // Try to extract from markdown code block first
              const jsonMatch = jsonString.match(
                /```json\s*([\s\S]*?)\s*```|(\[[\s\S]*\])|({[\s\S]*})/
              );
              if (!jsonMatch) {
                // Fallback to parsing the whole string if no markdown block or direct array/object found at top level
                logger.debug(
                  `[StrategyExecutor] Node ${node.id}: No JSON markdown code block found, attempting to parse entire input as JSON. Input: ${jsonString.substring(0, 100)}...`
                );
                output = JSON.parse(jsonString);
              } else {
                const extractedJson =
                  jsonMatch[1] || jsonMatch[2] || jsonMatch[3];
                output = JSON.parse(extractedJson);
                logger.debug(
                  `[StrategyExecutor] Node ${node.id}: Extracted and parsed JSON from code block/direct structure.`
                );
              }
            } catch (e) {
              logger.error(
                `[StrategyExecutor] Node ${node.id}: Failed to parse JSON string from variable '${node.input_variable}'. Error: ${e.message}. String: ${jsonString.substring(0, 200)}...`
              );
              throw new MCRError(
                ErrorCodes.JSON_PARSING_FAILED,
                `Failed to parse JSON for node ${node.id}: ${e.message}`
              );
            }
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: JSON parsing completed.`
            );
            break;

          case 'SIR_To_Prolog':
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `SIR_To_Prolog node ${node.id} missing 'input_variable'.`
              );
            }
            const sirJson = executionState[node.input_variable];
            if (typeof sirJson !== 'object' || sirJson === null) {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for SIR_To_Prolog node ${node.id} (variable '${node.input_variable}') is not an object. Found: ${typeof sirJson}`
              );
            }
            output = convertSirToProlog(
              sirJson,
              this.strategy.name || this.strategy.id
            ); // Pass strategy name for logging
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: SIR to Prolog conversion completed. Clauses generated: ${output.length}`
            );
            break;

          case 'Split_String_To_Array':
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Split_String_To_Array node ${node.id} missing 'input_variable'.`
              );
            }
            const stringToSplit = executionState[node.input_variable];
            if (typeof stringToSplit !== 'string') {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for Split_String_To_Array node ${node.id} (variable '${node.input_variable}') is not a string. Found: ${typeof stringToSplit}`
              );
            }
            const delimiter = node.delimiter || '\n'; // Default to newline
            output = stringToSplit
              .split(delimiter)
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: String splitting completed. Array size: ${output.length}`
            );
            break;

          case 'Extract_Prolog_Query': // For query strategies that output a query string
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Extract_Prolog_Query node ${node.id} missing 'input_variable'.`
              );
            }
            const rawQueryOutput = executionState[node.input_variable];
            if (typeof rawQueryOutput !== 'string') {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for Extract_Prolog_Query node ${node.id} (variable '${node.input_variable}') is not a string. Found: ${typeof rawQueryOutput}`
              );
            }
            let cleanedQuery = rawQueryOutput.trim();
            // Remove potential "prolog", "```prolog", "```" wrappers
            cleanedQuery = cleanedQuery
              .replace(/^(?:prolog\s*)?```(?:prolog)?\s*/i, '')
              .replace(/\s*```$/, '');

            if (cleanedQuery.startsWith('?-')) {
              cleanedQuery = cleanedQuery.substring(2).trim();
            }
            cleanedQuery = cleanedQuery.replace(/\.+$/, '').trim(); // Remove all trailing periods
            if (cleanedQuery) {
              cleanedQuery += '.'; // Add one period back
            } else {
              logger.warn(
                `[StrategyExecutor] Node ${node.id}: LLM generated empty Prolog query after cleaning: "${rawQueryOutput}"`
              );
              // Depending on strictness, could throw error or return empty string.
              // For now, let it proceed, downstream validation might catch it.
            }
            output = cleanedQuery;
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: Prolog query extraction completed. Query: "${output}"`
            );
            break;

          case 'Reasoner_Call':
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Reasoner_Call node ${node.id} missing 'input_variable'.`
              );
            }
            const queryToRun = executionState[node.input_variable];
            if (typeof queryToRun !== 'string') {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for Reasoner_Call node ${node.id} (variable '${node.input_variable}') is not a string. Found: ${typeof queryToRun}`
              );
            }
            // Use the session's knowledge base from the execution state.
            // This assumes 'existingFacts' is consistently populated in the initial context.
            const kbForReasonerCall = executionState.existingFacts || '';
            // Add ontology rules if they are also in the context
            const ontologyForReasonerCall = executionState.ontologyRules || '';
            const fullKbForCall = `${kbForReasonerCall}\n${ontologyForReasonerCall}`;

            output = await reasonerService.executeQuery(
              fullKbForCall,
              queryToRun
            );
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: Reasoner_Call completed. Results: ${JSON.stringify(output)}`
            );
            break;

          case 'LF_To_Prolog': {
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `LF_To_Prolog node ${node.id} missing 'input_variable'.`
              );
            }
            const logicalForm = executionState[node.input_variable];
            if (typeof logicalForm !== 'object' || logicalForm === null) {
              throw new MCRError(
                ErrorCodes.INVALID_NODE_INPUT,
                `Input for LF_To_Prolog node ${node.id} (variable '${node.input_variable}') is not an object. Found: ${typeof logicalForm}`
              );
            }
            output = convertLogicalFormToProlog(
              logicalForm,
              this.strategy.name || this.strategy.id
            );
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: Logical Form to Prolog conversion completed. Clauses generated: ${output.length}`
            );
            break;
          }

          case 'Conditional_Router': {
            if (!node.input_variable) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Conditional_Router node ${node.id} missing 'input_variable'.`
              );
            }
            if (!Array.isArray(node.branches) || node.branches.length === 0) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Conditional_Router node ${node.id} must define at least one branch.`
              );
            }
            const routerValue = executionState[node.input_variable];
            let matchedBranch = null;
            let defaultBranch = null;
            for (const branch of node.branches) {
              const conditionType = (branch.condition || 'default').toLowerCase();
              if (conditionType === 'default') {
                defaultBranch = branch;
                continue;
              }
              if (evaluateBranchCondition(branch, routerValue, executionState)) {
                matchedBranch = branch;
                break;
              }
            }
            if (!matchedBranch) {
              matchedBranch = defaultBranch;
            }
            if (!matchedBranch) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Conditional_Router node ${node.id} did not find a matching branch and no default branch was provided.`
              );
            }

            const rawTargets = Array.isArray(matchedBranch.target)
              ? matchedBranch.target
              : [matchedBranch.target];
            if (
              !rawTargets.every((target) => typeof target === 'string' && target.length > 0)
            ) {
              throw new MCRError(
                ErrorCodes.INVALID_STRATEGY_NODE,
                `Conditional_Router node ${node.id} branch is missing valid 'target' identifiers.`
              );
            }

            applyBranchAssignments(
              matchedBranch,
              routerValue,
              executionState,
              this.strategy.id,
              node.id
            );

            overriddenNextNodeIds = rawTargets;
            if (node.output_variable) {
              if (Object.prototype.hasOwnProperty.call(matchedBranch, 'output_value')) {
                output = matchedBranch.output_value;
              } else {
                output = routerValue;
              }
            } else if (
              Object.prototype.hasOwnProperty.call(matchedBranch, 'output_value')
            ) {
              output = matchedBranch.output_value;
            } else {
              output = undefined;
            }

            logger.debug(
              `[StrategyExecutor] Node ${node.id}: Conditional branch selected condition '${matchedBranch.condition || 'default'}' targeting nodes: ${overriddenNextNodeIds.join(', ')}`
            );
            break;
          }

          default:
            throw new MCRError(
              ErrorCodes.UNKNOWN_NODE_TYPE,
              `Unknown node type "${node.type}" in strategy ${this.strategy.id} for node ${node.id}.`
            );
        }

        if (node.output_variable) {
          if (output !== undefined) {
            executionState[node.output_variable] = output;
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: Stored output in variable '${node.output_variable}'. Value: ${JSON.stringify(output)}`
            );
          } else {
            logger.debug(
              `[StrategyExecutor] Node ${node.id}: No output produced to store in variable '${node.output_variable}'.`
            );
          }
        } else if (output !== undefined) {
          finalOutput = output;
          logger.debug(
            `[StrategyExecutor] Node ${node.id}: Output not stored in a variable, considered as potential final output. Value: ${JSON.stringify(output)}`
          );
        } else {
          logger.debug(
            `[StrategyExecutor] Node ${node.id}: No output to store or forward.`
          );
        }
        const adjacencyNextNodes = this.adjacencyMap.get(currentNodeId) || [];
        const nodesToSchedule =
          overriddenNextNodeIds !== undefined
            ? overriddenNextNodeIds
            : adjacencyNextNodes;
        nodesToSchedule.forEach((nextNodeId) => {
          if (!visited.has(nextNodeId) && !queue.includes(nextNodeId)) {
            queue.push(nextNodeId);
          }
        });
      } catch (error) {
        logger.error(
          `[StrategyExecutor] Error processing node ${node.id} (Type: ${node.type}) in strategy ${this.strategy.id}: ${error.message}`,
          { stack: error.stack, details: error.details }
        );
        // Enrich error with strategy and node context
        const enrichedError = new MCRError(
          error.code || ErrorCodes.STRATEGY_EXECUTION_ERROR,
          `Execution failed at node '${node.id}' (Type: ${node.type}) in strategy '${this.strategy.id}': ${error.message}`,
          error.details || { originalStack: error.stack }
        );
        enrichedError.strategyId = this.strategy.id;
        enrichedError.nodeId = node.id;
        enrichedError.nodeType = node.type;
        throw enrichedError;
      }
    }

    if (visited.size !== this.strategy.nodes.length) {
      const unvisitedNodes = this.strategy.nodes
        .filter((n) => !visited.has(n.id))
        .map((n) => n.id);
      logger.warn(
        `[StrategyExecutor] Strategy ${this.strategy.id} execution completed, but not all nodes were visited. Unvisited: ${unvisitedNodes.join(', ')}. This might be normal for conditional graphs.`
      );
      // Depending on graph type (e.g., if conditional paths are allowed), this might not be an error.
      // For simple sequential graphs, it would be.
    }

    // Determine the final output.
    // If an 'output_node_id' is specified in the strategy JSON, use its output.
    // Otherwise, use the 'finalOutput' collected (output of the last processed node without an output_variable).
    // Or, if a specific 'result_variable' is defined in strategy JSON, use that from executionState.
    let result;
    if (
      this.strategy.result_variable &&
      Object.prototype.hasOwnProperty.call(
        executionState,
        this.strategy.result_variable
      ) // Fixed: Use Object.prototype.hasOwnProperty.call
    ) {
      result = executionState[this.strategy.result_variable];
      logger.info(
        `[StrategyExecutor] Strategy "${this.strategy.id}" execution finished. Returning result from specified 'result_variable': ${this.strategy.result_variable}.`
      );
    } else if (finalOutput !== undefined) {
      result = finalOutput;
      logger.info(
        `[StrategyExecutor] Strategy "${this.strategy.id}" execution finished. Returning output of last processed node without an output_variable.`
      );
    } else {
      logger.warn(
        `[StrategyExecutor] Strategy "${this.strategy.id}" execution finished, but no clear final output was determined (no 'result_variable' set and last node might have saved its output). Returning entire execution state for debugging.`
      );
      result = executionState; // Fallback for debugging, not ideal for production
    }
    logger.debug(
      `[StrategyExecutor] Final execution result for strategy "${this.strategy.id}":`,
      result
    );
    return result;
  }
}

module.exports = StrategyExecutor;
