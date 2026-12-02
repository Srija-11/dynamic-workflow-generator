
# Dynamic Workflow Generator

An AI-powered web application that transforms natural-language business process descriptions into structured, visual and editable workflows using Google Gemini.

## Features

- Natural-language workflow generation using Gemini AI.
- Dynamic workflow visualization with colour-coded steps.
- Automatic identification of step names, types, execution sequences and dependencies.
- Six supported step types: Input, Approval, Notification, Decision, Action and End.
- Conditional branching with labelled connections.
- Add, edit, delete and reorder workflow steps.
- AI-powered regeneration after user modifications.
- Dynamic JSON representation and execution logic.
- Workflow validation, finalization and JSON export.
- Offline rule-based fallback.
- Browser-based local storage.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML5, JavaScript, Tailwind CSS |
| Backend | Node.js |
| LLM | Google Gemini 3.5 Flash-Lite |
| API | Gemini REST API |
| Visualization | HTML Cards, SVG |
| Data Format | JSON |
| Storage | localStorage |

## Installation and Setup

### Prerequisites

- Node.js 20.12 or higher
- Modern web browser
- Gemini API key for AI-powered generation

No external npm dependencies or build steps are required.

### 1. Configure Environment Variables

For Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

For Linux or macOS:

```bash
cp .env.example .env
```

Configure the `.env` file:

```env
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
PORT=3000
```

Obtain an API key from:
https://aistudio.google.com/apikey

### 2. Start the Application

```bash
npm start
```

### 3. Open in Browser

http://localhost:3000

Without an API key, the application operates using its built-in rule-based generator.

## Architecture

```text
Natural Language Input
         |
         v
Frontend Interface
         |
         v
Node.js Backend (/api/generate)
         |
         v
Google Gemini API
         |
         v
Structured Workflow JSON
         |
         v
Normalization and Validation
         |
         v
Dynamic Workflow Visualization
         |
         v
Edit / Add / Delete / Regenerate
         |
         v
Finalize and Export JSON
```

The application automatically switches to the offline generator if the LLM API is unavailable.

## How to Use

1. Enter a business process description.
2. Click Generate workflow.
3. View the generated diagram and execution logic.
4. Edit, add or remove steps using the Steps panel.
5. Regenerate the workflow after modifications.
6. Finalize and download the workflow as JSON.

## Example

Input:

> An employee submits a leave request, the manager reviews it, HR updates the leave balance if approved, otherwise the employee receives a rejection notification.

Generated workflow:

```text
       Submit Leave Request
                |
       Review Leave Request
                |
         Leave Approved?
           /         \
      Approved      Rejected
         |              |
   Update Leave    Send Rejection
      Balance       Notification
         |              |
         +------+-------+
                |
         End Leave Process
```

## Workflow JSON Structure

```json
{
  "title": "Document Submission",
  "steps": [
    {
      "id": "s1",
      "sequence": 1,
      "name": "Submit documents",
      "type": "Input",
      "actor": "Employee",
      "description": "Collect required documents.",
      "dependsOn": []
    },
    {
      "id": "s2",
      "sequence": 2,
      "name": "Submission complete",
      "type": "End",
      "actor": "",
      "description": "Complete the process.",
      "dependsOn": [
        {
          "id": "s1",
          "label": ""
        }
      ]
    }
  ]
}
```

The workflow diagram, execution logic and editor are dynamically generated from the JSON structure.

## Testing

The following functionality was manually tested:

| Test Case | Result |
|---|---|
| Employee onboarding workflow | Passed |
| Customer complaint resolution | Passed |
| Purchase approval workflow | Passed |
| Custom leave approval workflow | Passed |
| Gemini API integration | Passed |
| All six step types | Passed |
| Conditional branching visualization | Passed |
| Execution sequence and dependencies | Passed |
| Edit, add and delete steps | Passed |
| AI-powered regeneration | Passed |
| Finalization and JSON export | Passed |
| Offline fallback | Passed |

Run the automated test suite:

```bash
npm test
```

The suite contains 10 checks covering workflow generation, normalization, validation and layout.

## Project Structure

```text
dynamic_workflow_generator/
├── public/
│   ├── index.html
│   ├── app.js
│   └── workflow-core.js
├── server.js
├── package.json
├── test.js
├── .env.example
├── .gitignore
└── README.md
```

## Security

- API credentials are stored in environment variables.
- Sensitive credentials are excluded from version control.
- External API requests are handled by the backend.
- No API keys are hard-coded in the application.

## Limitations

- AI generation requires internet connectivity and available API quota.
- Offline generation supports basic sequential and conditional workflows.
- Persistence is limited to browser localStorage.
- The application models and visualizes workflows rather than executing business operations.
- Tailwind CSS requires internet access for CDN-based styling.

## Conclusion

The Dynamic Workflow Generator simplifies business process modelling through AI-powered generation, interactive visualization, conditional branching and editable JSON-based workflows.
