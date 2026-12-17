"""Loopback fixture for the opt-in Spring/MySQL integration tests."""
from datetime import date, timedelta
import os

import uvicorn

from app.config import Settings
from app.main import create_app
from .scenarios import milestone
from .test_service import ScriptedProvider


class IntegrationProvider(ScriptedProvider):
    async def generate(self, instruction, payload, output, usage):
        if output.__name__ == "Ranking":
            return await super().generate(instruction, payload, output, usage)
        usage.calls += 1
        if output.__name__ == "AdvisorAnswer":
            task = payload["tasks"][0]
            return output.model_validate(dict(answer=f"Prioritize {task['title']}.", route="answer",
                references=[dict(kind="task", id=task["id"])], nextActions=[], warnings=[], clarifications=[]))
        first = date.fromisoformat(payload["earliestDate"])
        a = milestone(earliestDate=str(first), latestDate=str(first + timedelta(days=14)))
        b = milestone("m2", "Test the script", prerequisites=["m1"], earliestDate=str(first + timedelta(days=15)),
                      latestDate=str(first + timedelta(days=30)))
        return output.model_validate(dict(milestones=[a, b], explanation="Practice and test the target skill.",
                                          warnings=[], assumptions=[]))


if __name__ == "__main__":
    uvicorn.run(create_app(Settings(service_token=os.environ["AI_SERVICE_TOKEN"]), IntegrationProvider()),
                host="127.0.0.1", port=18000, access_log=False)

