# Dynamic Workflow Generator

An AI-powered web application that converts natural-language business process descriptions into structured, visual and editable workflows using Google Gemini.

## Features

- AI-powered workflow generation from natural-language descriptions.
- Automatic identification of step names, types, sequences and dependencies.
- Six step types: Input, Approval, Notification, Decision, Action and End.
- Dynamic, colour-coded workflow visualization with conditional branching.
- Add, edit, delete and reorder workflow steps.
- Workflow regeneration with manual edit preservation.
- Dynamic execution logic and JSON representation.
- Dependency validation and circular dependency prevention.
- Workflow finalization and JSON export.
- Rule-based fallback when the LLM is unavailable.
- Browser-based persistence using localStorage.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML5, JavaScript, Tailwind CSS |
| Backend | Node.js |
| LLM | Google Gemini 3.5 Flash-Lite |
| API | Gemini REST API |
| Visualization | HTML, SVG |
| Data Format | JSON |
| Storage | localStorage |

## Installation and Setup

### Prerequisites

- Node.js 20.12 or higher
- Git
- Modern web browser
- Gemini API key (optional for rule-based generation)

No external npm dependencies, database or build steps are required.

### 1. Clone the Repository

```bash
git clone https://github.com/Srija-11/dynamic-workflow-generator.git
cd dynamic-workflow-generator
```

### 2. Configure Environment Variables

For Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

For Linux or macOS:

```bash
cp .env.example .env
```

Open `.env` and configure:

```env
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
PORT=3000
```

Obtain a Gemini API key from:
https://aistudio.google.com/apikey

### 3. Run the Project

From the project root directory, execute:

```bash
npm start
```

The Node.js server serves both the frontend and backend. No separate frontend terminal is required.

### 4. Open the Application

Visit:

http://localhost:3000

Without an API key, the application uses its built-in rule-based generator.

To stop the server, press `Ctrl + C`.

## Architecture

```text
Natural Language Input
         |
         v
Frontend Interface
         |
         v
Node.js Backend
         |
         v
Gemini API / Rule-based Fallback
         |
         v
Structured Workflow JSON
         |
         v
Normalization and Validation
         |
         v
Workflow Visualization and Execution Logic
         |
         v
Edit / Regenerate / Finalize / Export
```

The workflow JSON acts as the single source of truth for the diagram, step editor and execution logic.

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/generate` | Generate or regenerate a workflow |
| GET | `/api/health` | Check server and LLM configuration status |

## How to Use

1. Enter a business process description.
2. Click **Generate workflow**.
3. View the generated flowchart and execution logic.
4. Edit, add, delete or reorder steps and modify dependencies.
5. Click **Regenerate from edits**.
6. Finalize and download the workflow as JSON.

## Example

**Input:**

An employee submits a leave request, the manager reviews it, HR updates the leave balance if approved, otherwise the employee receives a rejection notification.

**Generated Workflow:**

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
      "description": "Submit required documents.",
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

## Project Structure

```text
dynamic-workflow-generator/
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

## Testing

Run the automated test suite:

```bash
npm test
```

The test suite covers workflow generation, normalization, validation and layout.

Manual testing includes:

- AI-powered workflow generation.
- Employee onboarding, complaint resolution and purchase approval workflows.
- Custom workflows and conditional branching.
- Step editing and dependency modification.
- Workflow regeneration and edit preservation.
- Finalization and JSON export.
- Rule-based fallback and localStorage persistence.

## Security

- API credentials are stored in environment variables.
- Sensitive files are excluded from version control.
- Gemini API requests are handled by the backend.
- No API keys are hard-coded in the application.

## Limitations

- AI generation requires internet connectivity and available API quota.
- Rule-based generation has limited support for complex business processes.
- Persistence is limited to browser localStorage.
- The application generates execution logic rather than executing actual business operations.
- Tailwind CSS requires internet connectivity for CDN-based styling.