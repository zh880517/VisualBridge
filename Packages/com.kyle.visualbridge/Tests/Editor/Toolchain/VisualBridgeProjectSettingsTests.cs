using System;
using System.IO;
using System.Linq;
using NUnit.Framework;
using UnityEngine;

namespace VisualBridge.Editor.Tests
{
    public sealed class VisualBridgeProjectSettingsTests
    {
        [Test]
        public void DefaultSettingsUseProjectRelativeAuthoringLayout()
        {
            var settings = ScriptableObject.CreateInstance<VisualBridgeProjectSettings>();
            try
            {
                var issues = VisualBridgeProjectSettingsValidator.Validate(Path.GetTempPath(), settings);

                Assert.That(issues, Is.Empty);
                Assert.That(settings.ReleaseRepository, Is.EqualTo(VisualBridgeProjectSettings.DefaultReleaseRepository));
                Assert.That(settings.AuthoringProjectPath, Is.EqualTo(VisualBridgeProjectSettings.DefaultAuthoringProject));
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }

        [Test]
        public void AuthoringProjectMustBeInsideGameConfigDirectory()
        {
            var settings = ScriptableObject.CreateInstance<VisualBridgeProjectSettings>();
            try
            {
                settings.GameConfigDirectory = "Config";
                settings.AuthoringProjectPath = "Other/VisualBridge.project.vbjson";

                var issues = VisualBridgeProjectSettingsValidator.Validate(Path.GetTempPath(), settings);

                Assert.That(issues.Any(issue => issue.Code == "path.authoringOutsideGameConfig"), Is.True);
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }

        [Test]
        public void ModuleEntryMustBeAProjectRelativeVbModuleInsideAuthoringRoot()
        {
            var settings = ScriptableObject.CreateInstance<VisualBridgeProjectSettings>();
            try
            {
                settings.SelectedModules.Add(new VisualBridgeModuleSelection
                {
                    id = "example.module",
                    entry = "Outside/example.js",
                });

                var issues = VisualBridgeProjectSettingsValidator.Validate(Path.GetTempPath(), settings);

                Assert.That(issues.Any(issue => issue.Code == "module.entryInvalid"), Is.True);
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }

        [Test]
        public void BackslashAndDotSegmentsAreRejected()
        {
            var settings = ScriptableObject.CreateInstance<VisualBridgeProjectSettings>();
            try
            {
                settings.GameConfigDirectory = "..\\Outside";

                var issues = VisualBridgeProjectSettingsValidator.Validate(Path.GetTempPath(), settings);

                Assert.That(issues.Any(issue => issue.Code == "path.invalid"), Is.True);
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }
    }
}
