# Strategy Engine Enhancements

This document describes the new enhancements made to the MCR strategy execution engine, implementing the suggestions from Category 2: Strategy Engine Enhancements.

## Overview

Two major enhancements have been implemented:

1. **Conditional Logic in Strategies** - Dynamic workflow routing based on execution state
2. **Logical Form (LF) System** - Direct JSON representation of Prolog terms

## 1. Conditional Logic in Strategies

### New Node Type: `Conditional_Router`

The `Conditional_Router` node type enables dynamic workflow routing based on the execution state. This transforms strategies from simple linear pipelines into intelligent, adaptive workflows.

#### Node Structure

```json
{
  "id": "check_sir_validity",
  "type": "Conditional_Router",
  "input_variable": "sir_json_object",
  "branches": [
    {
      "condition": "property_exists",
      "property": "error",
      "target": "step_retry_llm"
    },
    {
      "condition": "default",
      "target": "step_sir_to_prolog"
    }
  ]
}
```

#### Supported Conditions

- `property_exists`: Checks if a property exists in an object
- `property_equals`: Checks if a property equals a specific value
- `is_string`: Checks if the input is a string
- `is_object`: Checks if the input is an object
- `is_array`: Checks if the input is an array
- `string_contains`: Checks if a string contains a substring
- `array_length_greater_than`: Checks if an array length is greater than a value
- `default`: Always matches (used as fallback)

#### Benefits

- **Self-Correction**: Automatically retry failed operations with modified prompts
- **Adaptive Logic**: Route to different sub-workflows based on input characteristics
- **Error Handling**: Graceful handling of common translation failures
- **Intent Classification**: Route based on the type of input (fact, rule, query)

### Example Strategies

#### 1. SIR-R1 with Retry Logic
**File**: `strategies/sir-r1-assert-with-retry-strategy.json`

This strategy demonstrates error handling by checking if the SIR JSON contains an error property and routing to a retry node if needed.

#### 2. Adaptive LF Strategy
**File**: `strategies/lf-r2-adaptive-strategy.json`

This strategy classifies input intent and routes to specialized LF generation nodes for different types of statements.

## 2. Logical Form (LF) System

### Overview

Logical Form (LF) is a direct, 1-to-1 JSON representation of Prolog terms that eliminates the need for the intermediate SIR-to-Prolog conversion step.

### LF Structure

#### Facts
```json
{
  "type": "fact",
  "head": {
    "type": "predicate",
    "predicate": "human",
    "args": [{"type": "atom", "value": "john"}]
  },
  "isNegative": false
}
```

#### Rules
```json
{
  "type": "rule",
  "head": {
    "type": "predicate",
    "predicate": "mortal",
    "args": [{"type": "variable", "name": "X"}]
  },
  "body": [{
    "type": "predicate",
    "predicate": "human",
    "args": [{"type": "variable", "name": "X"}]
  }]
}
```

#### Term Types

- **Predicates**: `{"type": "predicate", "predicate": "name", "args": [...]}`
- **Variables**: `{"type": "variable", "name": "X"}`
- **Atoms**: `{"type": "atom", "value": "value"}`
- **Lists**: `{"type": "list", "elements": [...]}`

### New Node Type: `LF_To_Prolog`

Converts Logical Form JSON directly to Prolog clauses without intermediate conversion.

```json
{
  "id": "step3_lf_to_prolog",
  "type": "LF_To_Prolog",
  "input_variable": "lf_json_object",
  "output_variable": "prolog_clauses"
}
```

### New Prompt Template: `NL_TO_LOGICAL_FORM`

A specialized prompt template for generating Logical Form directly from natural language.

### Benefits

- **Simplification**: Eliminates the need for `convertSirToProlog` function
- **Reliability**: More direct mapping reduces conversion errors
- **Maintainability**: Less custom code to maintain
- **Extensibility**: Easy to adapt to other logic languages (e.g., Datalog)

### Example Strategies

#### 1. Basic LF Strategy
**File**: `strategies/lf-r1-assert-strategy.json`

A simple strategy that converts natural language to LF, then LF to Prolog.

#### 2. LF with Validation
**File**: `strategies/lf-r1-assert-with-validation-strategy.json`

Demonstrates LF validation and retry logic using conditional routing.

## Implementation Details

### Strategy Executor Updates

The `StrategyExecutor` class has been enhanced with:

1. **Conditional Routing Logic**: Modified execution flow to handle conditional routing
2. **LF Conversion Function**: New `convertLogicalFormToProlog()` function
3. **Error Handling**: New error code `CONDITIONAL_ROUTING_FAILED`

### Error Handling

New error code added to `src/errors.js`:
- `CONDITIONAL_ROUTING_FAILED`: When no condition matches and no default branch exists

### Prompt Templates

New prompt template added:
- `prompts/NL_TO_LOGICAL_FORM.js`: For generating Logical Form from natural language

## Usage Examples

### Creating a Conditional Strategy

```json
{
  "id": "my-conditional-strategy",
  "name": "My Conditional Strategy",
  "nodes": [
    {
      "id": "classify_input",
      "type": "LLM_Call",
      "prompt_text": {
        "system": "Classify the input",
        "user": "Classify: {{naturalLanguageText}}"
      },
      "output_variable": "classification"
    },
    {
      "id": "route_by_type",
      "type": "Conditional_Router",
      "input_variable": "classification",
      "branches": [
        {
          "condition": "string_contains",
          "value": "fact",
          "target": "process_fact"
        },
        {
          "condition": "default",
          "target": "process_other"
        }
      ]
    }
  ],
  "edges": [
    {"from": "classify_input", "to": "route_by_type"}
  ]
}
```

### Creating an LF Strategy

```json
{
  "id": "my-lf-strategy",
  "name": "My LF Strategy",
  "result_variable": "prolog_clauses",
  "nodes": [
    {
      "id": "nl_to_lf",
      "type": "LLM_Call",
      "prompt_template_name": "NL_TO_LOGICAL_FORM",
      "output_variable": "lf_json_string"
    },
    {
      "id": "parse_lf",
      "type": "Parse_JSON",
      "input_variable": "lf_json_string",
      "output_variable": "lf_json_object"
    },
    {
      "id": "lf_to_prolog",
      "type": "LF_To_Prolog",
      "input_variable": "lf_json_object",
      "output_variable": "prolog_clauses"
    }
  ],
  "edges": [
    {"from": "nl_to_lf", "to": "parse_lf"},
    {"from": "parse_lf", "to": "lf_to_prolog"}
  ]
}
```

## Testing

The enhancements have been thoroughly tested with comprehensive test cases covering:

1. Conditional routing with various condition types
2. Logical Form generation and conversion
3. Complex strategies combining both features
4. Error handling and edge cases

All tests pass successfully, confirming the robustness of the implementation.

## Migration Guide

### For Existing Strategies

Existing strategies continue to work without modification. The new features are additive and backward-compatible.

### For New Strategies

Consider using the new features for:

- **Error-prone operations**: Use conditional routing for retry logic
- **Complex workflows**: Use conditional routing for intent-based processing
- **Simplified pipelines**: Use LF instead of SIR for more direct conversion
- **Validation needs**: Combine LF with conditional routing for robust validation

## Future Enhancements

The new architecture enables several future enhancements:

1. **More Condition Types**: Additional condition types can be easily added
2. **Parallel Execution**: Conditional routing could be extended to support parallel branches
3. **Loop Constructs**: While loops and iteration could be added
4. **Sub-strategies**: Strategies could call other strategies as subroutines
5. **State Management**: More sophisticated state management across conditional branches

## Conclusion

These enhancements significantly increase the power and flexibility of the MCR strategy engine, enabling more robust, intelligent, and maintainable translation workflows. The conditional routing system provides dynamic adaptability, while the Logical Form system simplifies and improves the core translation pipeline.