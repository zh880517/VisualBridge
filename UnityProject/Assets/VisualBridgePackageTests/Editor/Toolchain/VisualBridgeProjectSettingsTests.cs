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
                Assert.That(settings.ConfigDirectory, Is.EqualTo(VisualBridgeProjectSettings.DefaultConfigDirectory));
                Assert.That(settings.VisualBridgeDirectory, Is.EqualTo(VisualBridgeProjectSettings.DefaultVisualBridgeDirectory));
                Assert.That(settings.AuthoringProjectPath, Is.EqualTo("Config/VisualBridge.vbproject"));
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }

        [Test]
        public void ConfigAndVisualBridgeDirectoriesMustBeNormalized()
        {
            var settings = ScriptableObject.CreateInstance<VisualBridgeProjectSettings>();
            try
            {
                settings.ConfigDirectory = "..\\Outside";

                var issues = VisualBridgeProjectSettingsValidator.Validate(Path.GetTempPath(), settings);

                Assert.That(issues.Any(issue => issue.Code == "path.invalid"), Is.True);
            }
            finally { UnityEngine.Object.DestroyImmediate(settings); }
        }

        [Test]
        public void ModuleEntryMustBeAProjectRelativeVbModuleInsideExternRoot()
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
